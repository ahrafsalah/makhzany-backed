import { Router } from "express";
import mongoose from "mongoose";
import AuditLog from "../models/AuditLog.js";
import { requireOwner } from "../utils/owner.js";
import { audit } from "../utils/audit.js";
import { zonedParts } from "../utils/dates.js";

const router = Router();

router.get("/", async (req, res, next) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);
    const [rows, total] = await Promise.all([
      AuditLog.find()
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      AuditLog.countDocuments(),
    ]);
    res.json({
      status: "success",
      data: rows,
      meta: { page, limit, total, pages: Math.max(Math.ceil(total / limit), 1) },
    });
  } catch (err) {
    next(err);
  }
});

// آثار الأفعال التي لا رجعة فيها لا تُمسح من أي أحد
const PROTECTED = ["audit.delete", "move.delete", "data.restore"];

router.delete("/:id", requireOwner, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id))
      return res.status(400).json({ status: "fail", message: "المعرف غير صالح" });
    const row = await AuditLog.findById(req.params.id);
    if (!row)
      return res.status(404).json({ status: "fail", message: "السجل غير موجود" });
    if (PROTECTED.includes(row.action))
      return res.status(400).json({ status: "fail", message: "هذا السطر محمي ولا يمكن حذفه" });
    await AuditLog.findByIdAndDelete(row._id);
    await audit(
      req,
      "audit.delete",
      `حذف سطرًا من السجل (كان باسم ${row.userName || "—"} بتاريخ ${zonedParts(row.createdAt).day})`,
    );
    res.json({ status: "success", data: null });
  } catch (err) {
    next(err);
  }
});

export default router;
