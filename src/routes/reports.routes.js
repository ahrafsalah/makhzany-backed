import { Router } from "express";
import Item from "../models/Item.js";
import Move from "../models/Move.js";
import mongoose from "mongoose";
import { requireAdmin } from "../middleware/auth.js";
import { isAdmin, publicItem, publicMove } from "../utils/access.js";
import {
  TIMEZONE,
  addDays,
  isValidDay,
  startOfZonedDay,
  zonedParts,
} from "../utils/dates.js";
import {
  PERIODS,
  buildPeriodReport,
  periodDays,
} from "../utils/periodReport.js";

const router = Router();

const DAY = 24 * 60 * 60 * 1000;
const ITEM_FIELDS = "name sku unit category";

const suggestedOrder = (item) =>
  Math.max(Math.ceil(item.minStock * 2 - item.quantity), 1);

router.get("/summary", async (req, res, next) => {
  try {
    const now = new Date();
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 14, 1), 90);
    const today = zonedParts(now).day;
    const sinceDay = addDays(today, -(days - 1));
    const since = startOfZonedDay(sinceDay);
    const startOfToday = startOfZonedDay(today);

    const [items, recentMoves, todayMoves, series] = await Promise.all([
      Item.find().lean(),
      Move.find({ cancelledAt: null })
        .populate("lines.item", ITEM_FIELDS)
        .sort({ movedAt: -1, createdAt: -1 })
        .limit(15),
      Move.countDocuments({ cancelledAt: null, movedAt: { $gte: startOfToday } }),
      Move.aggregate([
        {
          $match: {
            cancelledAt: null,
            movedAt: { $gte: since },
            type: { $in: ["in", "out"] },
          },
        },
        { $unwind: "$lines" },
        {
          $group: {
            _id: {
              day: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$movedAt",
                  timezone: TIMEZONE,
                },
              },
              type: "$type",
            },
            units: { $sum: "$lines.quantity" },
          },
        },
      ]),
    ]);

    const totalItems = items.length;
    const totalUnits = items.reduce((sum, i) => sum + i.quantity, 0);
    const totalCostValue = items.reduce(
      (sum, i) => sum + i.quantity * i.costPrice,
      0,
    );
    const totalSellValue = items.reduce(
      (sum, i) => sum + i.quantity * i.sellPrice,
      0,
    );

    const lowStockItems = items
      .filter((i) => i.quantity <= i.minStock)
      .map((i) => ({ ...i, suggestedOrder: suggestedOrder(i) }))
      .sort((a, b) => a.quantity - b.quantity);
    const outOfStockCount = items.filter((i) => i.quantity <= 0).length;
    const limit = now.getTime() + 30 * DAY;
    const expiringItems = items
      .filter(
        (i) =>
          i.expiry && i.quantity > 0 && new Date(i.expiry).getTime() <= limit,
      )
      .sort((a, b) => new Date(a.expiry) - new Date(b.expiry));

    const categoryMap = new Map();
    for (const item of items) {
      const cat = item.category || "general";
      const current = categoryMap.get(cat) || {
        category: cat,
        itemsCount: 0,
        totalUnits: 0,
        costValue: 0,
      };
      current.itemsCount += 1;
      current.totalUnits += item.quantity;
      current.costValue += item.quantity * item.costPrice;
      categoryMap.set(cat, current);
    }
    const byKey = new Map(
      series.map((s) => [`${s._id.day}|${s._id.type}`, s.units]),
    );
    const movesByDay = Array.from({ length: days }, (_, idx) => {
      const day = addDays(sinceDay, idx);
      return {
        day,
        in: byKey.get(`${day}|in`) || 0,
        out: byKey.get(`${day}|out`) || 0,
      };
    });

    const data = {
      totalItems,
      totalUnits,
      totalCostValue,
      totalSellValue,
      lowStockCount: lowStockItems.length,
      outOfStockCount,
      todayMoves,
      lowStockItems,
      expiringItems,
      byCategory: Array.from(categoryMap.values()).sort(
        (a, b) => b.costValue - a.costValue,
      ),
      movesByDay,
      recentMoves,
    };
    if (!isAdmin(req)) {
      delete data.totalCostValue;
      data.byCategory = [];
      data.lowStockItems = lowStockItems.map((i) => publicItem(i, req));
      data.expiringItems = expiringItems.map((i) => publicItem(i, req));
      data.recentMoves = recentMoves.map((m) => publicMove(m, req));
    }
    res.json({ status: "success", data });
  } catch (err) {
    next(err);
  }
});

const loadMoves = ({ start, end }, warehouse) =>
  Move.find({
    cancelledAt: null,
    ...(warehouse === undefined ? {} : { warehouse }),
    movedAt: { $gte: startOfZonedDay(start), $lt: startOfZonedDay(end) },
  })
    .populate("lines.item", "name sku unit costPrice")
    .populate("createdBy", "name")
    .lean();

router.get("/period", requireAdmin, async (req, res, next) => {
  try {
    const period = req.query.period || "day";
    const date = req.query.date || zonedParts(new Date()).day;
    if (!PERIODS.includes(period) || !isValidDay(date))
      return res
        .status(400)
        .json({ status: "fail", message: "نوع الفترة أو التاريخ غير صالح" });

    // warehouse: غير مرسل = الكل، "main" = الرئيسي
    const w = req.query.warehouse;
    if (w && w !== "main" && !mongoose.isValidObjectId(w))
      return res.status(400).json({ status: "fail", message: "المخزن غير صالح" });
    const warehouse = !w ? undefined : w === "main" ? null : w;

    const range = periodDays(period, date);
    const previousRange = periodDays(period, addDays(range.start, -1));
    const [moves, previousMoves] = await Promise.all([
      loadMoves(range, warehouse),
      loadMoves(previousRange, warehouse),
    ]);

    res.json({
      status: "success",
      data: {
        period,
        from: range.start,
        to: addDays(range.end, -1),
        ...buildPeriodReport(period, range, moves),
        previous: buildPeriodReport(period, previousRange, previousMoves).totals,
      },
    });
  } catch (err) {
    next(err);
  }
});

export default router;
