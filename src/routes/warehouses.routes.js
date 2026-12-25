import { Router } from "express";
import mongoose from "mongoose";
import Warehouse from "../models/Warehouse.js";
import Item from "../models/Item.js";
import Move from "../models/Move.js";
import { requireAdmin } from "../middleware/auth.js";
import { fail } from "../utils/http.js";
import { audit } from "../utils/audit.js";

const router = Router();

router.get("/", async (req, res, next) => {
  try {
    res.json({ status: "success", data: await Warehouse.find().sort({ name: 1 }).lean() });
  } catch (err) {
    next(err);
  }
});

router.post("/", requireAdmin, async (req, res, next) => {
  try {
    const name = String(req.body?.name ?? "").trim();
    if (name.length < 2) return fail(res, 400, "اسم المخزن مطلوب (حرفين على الأقل)");
    const warehouse = await Warehouse.create({ name });
    await audit(req, "warehouse.create", `أضاف المخزن ${name}`);
    res.status(201).json({ status: "success", data: warehouse });
  } catch (err) {
    if (err.code === 11000) return fail(res, 409, "المخزن موجود بالفعل");
    next(err);
  }
});

router.delete("/:id", requireAdmin, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) return fail(res, 400, "المعرف غير صالح");
    if (await Item.countDocuments({ "branchStock.warehouse": id }))
      return fail(res, 400, "حوّل رصيد المخزن أولًا قبل حذفه");
    if (await Move.countDocuments({ $or: [{ warehouse: id }, { toWarehouse: id }] }))
      return fail(res, 400, "لا يمكن حذف مخزن له حركات مسجلة");
    const warehouse = await Warehouse.findByIdAndDelete(id);
    if (!warehouse) return fail(res, 404, "المخزن غير موجود");
    await audit(req, "warehouse.delete", `حذف المخزن ${warehouse.name}`);
    res.json({ status: "success", data: null });
  } catch (err) {
    next(err);
  }
});

export default router;
