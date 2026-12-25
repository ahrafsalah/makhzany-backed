import { Router } from "express";
import mongoose from "mongoose";
import Item from "../models/Item.js";
import Move, { REASONS } from "../models/Move.js";
import Setting from "../models/Setting.js";
import Customer from "../models/Customer.js";
import Supplier from "../models/Supplier.js";
import Warehouse from "../models/Warehouse.js";
import { requireAdmin } from "../middleware/auth.js";
import { runInTransaction } from "../utils/transaction.js";
import { HttpError, fail } from "../utils/http.js";
import { endOfZonedDay, isValidDay, startOfZonedDay } from "../utils/dates.js";
import { qtyIn, setQtyIn } from "../utils/stock.js";
import { isAdmin, publicMove } from "../utils/access.js";
import { audit } from "../utils/audit.js";
import { requireOwner } from "../utils/owner.js";
import { reasonRules } from "../utils/reasons.js";

const router = Router();
const ITEM_FIELDS = "name sku unit category barcode";
const TYPE_NAMES = { in: "دخول", out: "خروج", adjust: "جرد", transfer: "تحويل" };

const isId = (id) => mongoose.isValidObjectId(id);
const round = (n) => Math.round(n * 1000) / 1000;
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const withDetails = (query) =>
  query
    .populate("lines.item", ITEM_FIELDS)
    .populate("createdBy", "name")
    .populate("cancelledBy", "name")
    .populate("warehouse", "name")
    .populate("toWarehouse", "name");

function sendError(res, next, err) {
  if (err instanceof HttpError) return fail(res, err.status, err.message);
  if (err.name === "ValidationError") return fail(res, 400, err.message);
  next(err);
}

function parseNumber(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (String(value).trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

async function nextInvoiceNumber(session) {
  const settings = await Setting.findOneAndUpdate(
    { key: "main" },
    { $inc: { lastInvoiceNumber: 1 } },
    { new: true, upsert: true, setDefaultsOnInsert: true, session },
  );
  return `${settings.invoicePrefix ?? "INV-"}${String(settings.lastInvoiceNumber).padStart(4, "0")}`;
}

export async function computeSaleTotals(body, subtotal, session) {
  const discountType = body.discountType === "percent" ? "percent" : "amount";
  const discountValue =
    body.discountValue === undefined || body.discountValue === ""
      ? 0
      : parseNumber(body.discountValue);
  if (discountValue === null) throw new HttpError(400, "قيمة الخصم غير صالحة");
  if (discountType === "percent" && discountValue > 100)
    throw new HttpError(400, "نسبة الخصم لا تزيد عن 100%");

  const discountAmount =
    discountType === "percent"
      ? round((subtotal * discountValue) / 100)
      : round(discountValue);
  if (discountAmount > subtotal)
    throw new HttpError(400, "الخصم أكبر من إجمالي الفاتورة");

  let taxRate;
  if (body.taxRate === undefined || body.taxRate === "" || body.taxRate === null) {
    taxRate =
      (await Setting.findOne({ key: "main" }).session(session))?.taxRate ?? 0;
  } else {
    taxRate = parseNumber(body.taxRate);
    if (taxRate === null || taxRate > 100)
      throw new HttpError(400, "نسبة الضريبة غير صالحة");
  }

  const taxable = round(subtotal - discountAmount);
  const taxAmount = round((taxable * taxRate) / 100);
  return {
    discountType,
    discountValue,
    discountAmount,
    taxRate,
    taxAmount,
    total: round(taxable + taxAmount),
  };
}

function validateBody({ type, reason, lines, movedAt }) {
  if (!Object.hasOwn(REASONS, type)) {
    throw new HttpError(
      400,
      "نوع الحركة يجب أن يكون أحد: " + Object.keys(REASONS).join(", "),
    );
  }

  const fixed = { adjust: "stocktake", transfer: "warehouse_transfer" };
  const finalReason = fixed[type] ?? reason;
  if (!Object.hasOwn(REASONS[type], finalReason)) {
    throw new HttpError(
      400,
      `السبب يجب أن يكون أحد: ${Object.keys(REASONS[type]).join(", ")}`,
    );
  }

  if (!Array.isArray(lines) || lines.length === 0) {
    throw new HttpError(400, "أضف صنفًا واحدًا على الأقل");
  }

  const seen = new Set();
  const parsedLines = lines.map((line, i) => {
    const itemId = line?.itemId;
    const quantity = parseNumber(line?.quantity);

    if (typeof itemId !== "string" || !isId(itemId)) {
      throw new HttpError(400, `السطر ${i + 1}: معرف الصنف غير صالح`);
    }
    if (seen.has(itemId.toLowerCase())) {
      throw new HttpError(400, `السطر ${i + 1}: الصنف مكرر`);
    }
    seen.add(itemId.toLowerCase());

    if (quantity === null || (type !== "adjust" && quantity === 0)) {
      throw new HttpError(400, `السطر ${i + 1}: كمية غير صالحة`);
    }

    let unitPrice;
    if (line.unitPrice !== undefined && line.unitPrice !== null && line.unitPrice !== "") {
      unitPrice = parseNumber(line.unitPrice);
      if (unitPrice === null) {
        throw new HttpError(400, `السطر ${i + 1}: سعر الوحدة غير صالح`);
      }
    }

    return { itemId, quantity, unitPrice };
  });

  const date = movedAt ? new Date(movedAt) : new Date();
  if (Number.isNaN(date.getTime())) {
    throw new HttpError(400, "التاريخ غير صالح");
  }

  return { type, reason: finalReason, lines: parsedLines, movedAt: date };
}

async function readWarehouse(value, session) {
  if (!value) return null;
  if (!isId(value) || !(await Warehouse.findById(value).session(session)))
    throw new HttpError(400, "المخزن غير موجود");
  return value;
}

/** العميل أو المورد المرتبط بالحركة. الآجل يشترط اسمًا، والاسم الجديد يُنشأ. */
async function resolveParty(type, reason, name, credit, session) {
  const Model =
    type === "in" && reason === "purchase"
      ? Supplier
      : (type === "out" && reason === "sale") || reason === "customer_return"
        ? Customer
        : null;
  if (!Model) return null;
  if (!name) {
    if (credit) throw new HttpError(400, "اكتب اسم العميل أو المورد للبيع الآجل");
    return null;
  }
  const found = await Model.findOne({ name }).session(session);
  if (found) return found._id;
  if (!credit) return null;
  const [created] = await Model.create([{ name }], { session });
  return created._id;
}

router.get("/reasons", (req, res) => {
  res.json({ status: "success", data: REASONS });
});

router.get("/", async (req, res, next) => {
  try {
    const { itemId, type, invoiceNumber, search, dateFrom, dateTo } = req.query;
    const filter = {};

    if (itemId) {
      if (!isId(itemId)) throw new HttpError(400, "معرف الصنف غير صالح");
      filter["lines.item"] = itemId;
    }
    if (typeof type === "string" && Object.hasOwn(REASONS, type)) {
      filter.type = type;
    }

    if (typeof invoiceNumber === "string" && invoiceNumber.trim()) {
      filter.invoiceNumber = new RegExp(escapeRegex(invoiceNumber.trim()), "i");
    }

    if (typeof search === "string" && search.trim()) {
      const rx = new RegExp(escapeRegex(search.trim()), "i");
      const itemIds = await Item.find({
        $or: [{ name: rx }, { sku: rx }],
      }).distinct("_id");
      filter.$or = [
        { invoiceNumber: rx },
        { counterparty: rx },
        { "lines.item": { $in: itemIds } },
      ];
    }

    if (dateFrom || dateTo) {
      filter.movedAt = {};
      if (dateFrom) {
        if (!isValidDay(dateFrom)) throw new HttpError(400, "التاريخ غير صالح");
        filter.movedAt.$gte = startOfZonedDay(dateFrom);
      }
      if (dateTo) {
        if (!isValidDay(dateTo)) throw new HttpError(400, "التاريخ غير صالح");
        filter.movedAt.$lte = endOfZonedDay(dateTo);
      }
    }

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 500, 1), 2000);

    // بدون page يبقى السلوك القديم (قائمة كاملة حتى limit)
    const paged = req.query.page !== undefined;
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const [moves, total] = await Promise.all([
      withDetails(Move.find(filter))
        .sort({ movedAt: -1, createdAt: -1, _id: -1 })
        .skip(paged ? (page - 1) * limit : 0)
        .limit(limit),
      paged ? Move.countDocuments(filter) : null,
    ]);

    res.json({
      status: "success",
      results: moves.length,
      data: moves.map((m) => publicMove(m, req)),
      ...(paged
        ? { meta: { page, limit, total, pages: Math.max(Math.ceil(total / limit), 1) } }
        : {}),
    });
  } catch (err) {
    sendError(res, next, err);
  }
});

router.post("/", async (req, res, next) => {
  try {
    const body = req.body || {};
    const { type, reason, lines, movedAt } = validateBody(body);
    const isStocktake = type === "adjust";
    const isTransfer = type === "transfer";
    const isSale = type === "out" && reason === "sale";
    const credit =
      body.paymentMethod === "credit" &&
      (isSale || reason === "purchase" || reason === "customer_return");
    if (credit && reason === "purchase" && !isAdmin(req))
      throw new HttpError(403, "الشراء الآجل للمدير فقط");
    const rules = reasonRules(type, reason);
    const counterparty = rules.party ? String(body.counterparty ?? "").trim() : "";

    const moveId = await runInTransaction(async (session) => {
      const warehouse = await readWarehouse(body.warehouse, session);
      const toWarehouse = isTransfer
        ? await readWarehouse(body.toWarehouse, session)
        : null;
      if (isTransfer && String(warehouse ?? "") === String(toWarehouse ?? ""))
        throw new HttpError(400, "اختر مخزنين مختلفين");

      const changed = [];
      const moveLines = [];

      for (const line of lines) {
        const item = await Item.findById(line.itemId).session(session);
        if (!item) throw new HttpError(404, `الصنف غير موجود: ${line.itemId}`);

        const previousQuantity = qtyIn(item, warehouse);
        let newQuantity;

        if (type === "in") {
          newQuantity = round(previousQuantity + line.quantity);
        } else if (type === "adjust") {
          newQuantity = line.quantity;
        } else {
          if (line.quantity > previousQuantity) {
            throw new HttpError(
              400,
              `الكمية غير كافية للصنف "${item.name}". المتاح: ${previousQuantity}، المطلوب: ${line.quantity}`,
            );
          }
          newQuantity = round(previousQuantity - line.quantity);
        }

        // السعر يُقبل للشراء والبيع والمرتجع فقط، وما عداها بالتكلفة
        const fallback = rules.atSellPrice ? item.sellPrice : item.costPrice;
        const unitPrice = rules.priced
          ? (line.unitPrice ?? fallback ?? 0)
          : (item.costPrice ?? 0);

        // تُقرأ قبل تحديث سعر الشراء في حالة الشراء
        const unitCost =
          type === "in" && reason === "purchase" && line.unitPrice > 0
            ? line.unitPrice
            : (item.costPrice ?? 0);
        const difference = round(newQuantity - previousQuantity);
        const lineTotal = round(
          (isStocktake ? difference : line.quantity) * unitPrice,
        );

        setQtyIn(item, warehouse, newQuantity);
        if (isTransfer)
          setQtyIn(item, toWarehouse, round(qtyIn(item, toWarehouse) + line.quantity));

        if (type === "in" && reason === "purchase" && line.unitPrice > 0) {
          item.costPrice = line.unitPrice;
        }
        changed.push(item);

        moveLines.push({
          item: item._id,
          quantity: line.quantity,
          previousQuantity,
          newQuantity,
          difference,
          unitPrice,
          unitCost,
          lineTotal,
        });
      }

      const subtotal = round(moveLines.reduce((sum, l) => sum + l.lineTotal, 0));
      const sale = isSale ? await computeSaleTotals(body, subtotal, session) : null;
      const total = sale ? sale.total : subtotal;

      let paidAmount = total;
      if (credit) {
        paidAmount = parseNumber(body.paidAmount ?? 0) ?? 0;
        if (paidAmount > total)
          throw new HttpError(400, "المدفوع أكبر من إجمالي الفاتورة");
      }

      // كل التحقق تم، نكتب الآن
      const partyId = await resolveParty(type, reason, counterparty, credit, session);
      for (const item of changed) await item.save({ session });

      let invoiceNumber = rules.reference
        ? String(body.invoiceNumber ?? "").trim()
        : "";
      if (isSale && !invoiceNumber)
        invoiceNumber = await nextInvoiceNumber(session);

      const [move] = await Move.create(
        [
          {
            type,
            reason,
            invoiceNumber,
            counterparty,
            partyId,
            paymentMethod: credit ? "credit" : "cash",
            paidAmount: isStocktake || isTransfer ? 0 : paidAmount,
            warehouse,
            toWarehouse,
            lines: moveLines,
            subtotal,
            ...(sale ?? {}),
            total,
            note: String(body.note ?? ""),
            movedAt,
            createdBy: req.user?._id,
          },
        ],
        { session },
      );

      return move._id;
    });

    const move = await withDetails(Move.findById(moveId));
    await audit(
      req,
      "move.create",
      `${TYPE_NAMES[type]} ${move.lines.length} صنف ${move.invoiceNumber ? "#" + move.invoiceNumber : ""}`,
    );
    res.status(201).json({ status: "success", data: publicMove(move, req) });
  } catch (err) {
    sendError(res, next, err);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    if (!isId(req.params.id)) throw new HttpError(400, "معرف الحركة غير صالح");
    const move = await withDetails(Move.findById(req.params.id));
    if (!move) throw new HttpError(404, "الحركة غير موجودة");
    res.json({ status: "success", data: publicMove(move, req) });
  } catch (err) {
    sendError(res, next, err);
  }
});

router.post("/:id/cancel", requireAdmin, async (req, res, next) => {
  try {
    if (!isId(req.params.id)) throw new HttpError(400, "معرف الحركة غير صالح");
    const cancelReason = String(req.body?.reason ?? "").trim();
    if (!cancelReason) throw new HttpError(400, "اكتب سبب الإلغاء");

    const cancelled = await runInTransaction(async (session) => {
      const move = await Move.findById(req.params.id).session(session);
      if (!move) throw new HttpError(404, "الحركة غير موجودة");
      if (move.cancelledAt) throw new HttpError(400, "الحركة ملغاة بالفعل");

      const changed = [];
      for (const line of move.lines) {
        const item = await Item.findById(line.item).session(session);
        if (!item) continue;

        const apply = (warehouse, delta) => {
          const restored = round(qtyIn(item, warehouse) + delta);
          if (restored < 0)
            throw new HttpError(
              400,
              `لا يمكن إلغاء الحركة: رصيد "${item.name}" سيصبح بالسالب`,
            );
          setQtyIn(item, warehouse, restored);
        };
        if (move.type === "transfer") apply(move.toWarehouse, -line.quantity);
        apply(move.warehouse, -line.difference);
        changed.push(item);
      }

      for (const item of changed) await item.save({ session });
      move.cancelledAt = new Date();
      move.cancelledBy = req.user._id;
      move.cancelReason = cancelReason;
      await move.save({ session });
      return move;
    });

    await audit(
      req,
      "move.cancel",
      `ألغى حركة ${TYPE_NAMES[cancelled.type]} ${cancelled.invoiceNumber ? "#" + cancelled.invoiceNumber : ""} — السبب: ${cancelReason}`,
    );
    res.json({ status: "success", data: null });
  } catch (err) {
    sendError(res, next, err);
  }
});

// الحذف النهائي للحركة الملغاة فقط: رصيدها رُدَّ بالفعل عند الإلغاء
router.delete("/:id", requireOwner, async (req, res, next) => {
  try {
    if (!isId(req.params.id)) throw new HttpError(400, "معرف الحركة غير صالح");
    const move = await Move.findById(req.params.id);
    if (!move) throw new HttpError(404, "الحركة غير موجودة");
    if (!move.cancelledAt)
      throw new HttpError(400, "ألغِ الحركة أولًا ثم احذفها");
    if (move.reason === "sale" && move.invoiceNumber)
      throw new HttpError(400, "فاتورة البيع الملغاة تبقى محفوظة حتى لا ينكسر تسلسل الأرقام");
    await move.deleteOne();
    await audit(
      req,
      "move.delete",
      `حذف نهائيًا حركة ${TYPE_NAMES[move.type]} ملغاة ${move.invoiceNumber ? "#" + move.invoiceNumber : ""}`,
    );
    res.json({ status: "success", data: null });
  } catch (err) {
    sendError(res, next, err);
  }
});

export default router;
