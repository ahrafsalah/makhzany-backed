import { Router } from "express";
import mongoose from "mongoose";
import Customer from "../models/Customer.js";
import Supplier from "../models/Supplier.js";
import Move from "../models/Move.js";
import Payment from "../models/Payment.js";
import { fail } from "../utils/http.js";
import { isAdmin } from "../utils/access.js";
import { audit } from "../utils/audit.js";
import { buildStatement } from "../utils/balances.js";

// الموظف يتعامل مع العملاء فقط، وحسابات الموردين للمدير
const router = Router();
const MODELS = { customer: Customer, supplier: Supplier };

router.param("type", (req, res, next, type) => {
  if (!Object.hasOwn(MODELS, type)) return fail(res, 404, "نوع الحساب غير معروف");
  if (type === "supplier" && !isAdmin(req))
    return fail(res, 403, "هذا الإجراء للمدير فقط");
  next();
});
router.param("id", (req, res, next, id) =>
  mongoose.isValidObjectId(id) ? next() : fail(res, 400, "المعرف غير صالح"),
);

function handle(res, next, err) {
  if (err.code === 11000) return fail(res, 409, "الاسم موجود بالفعل");
  if (err.name === "ValidationError" || err.name === "CastError")
    return fail(res, 400, err.message);
  next(err);
}

const readParty = (body = {}, admin) => {
  const out = {};
  if (body.name !== undefined) out.name = String(body.name).trim();
  if (body.phone !== undefined) out.phone = String(body.phone).trim();
  if (admin && body.openingBalance !== undefined)
    out.openingBalance = Number(body.openingBalance) || 0;
  return out;
};

const loadHistory = (filter) =>
  Promise.all([
    Move.find({ ...filter, paymentMethod: "credit", cancelledAt: null }).lean(),
    Payment.find({ ...filter, cancelledAt: null }).lean(),
  ]);

router.get("/:type", async (req, res, next) => {
  try {
    const parties = await MODELS[req.params.type].find().sort({ name: 1 }).lean();
    const [moves, payments] = await loadHistory({
      partyId: { $in: parties.map((p) => p._id) },
    });
    const data = parties.map((party) => ({
      ...party,
      balance: buildStatement(
        party,
        moves.filter((m) => String(m.partyId) === String(party._id)),
        payments.filter((p) => String(p.partyId) === String(party._id)),
      ).balance,
    }));
    res.json({ status: "success", data });
  } catch (err) {
    handle(res, next, err);
  }
});

router.post("/:type", async (req, res, next) => {
  try {
    const party = await MODELS[req.params.type].create(readParty(req.body, isAdmin(req)));
    await audit(req, "party.create", `أضاف ${party.name}`);
    res.status(201).json({ status: "success", data: party });
  } catch (err) {
    handle(res, next, err);
  }
});

router.get("/:type/:id", async (req, res, next) => {
  try {
    const party = await MODELS[req.params.type].findById(req.params.id).lean();
    if (!party) return fail(res, 404, "الحساب غير موجود");
    const [moves, payments] = await loadHistory({ partyId: party._id });
    res.json({
      status: "success",
      data: { party, ...buildStatement(party, moves, payments) },
    });
  } catch (err) {
    handle(res, next, err);
  }
});

router.post("/:type/:id/payments", async (req, res, next) => {
  try {
    const party = await MODELS[req.params.type].findById(req.params.id);
    if (!party) return fail(res, 404, "الحساب غير موجود");
    const amount = Number(req.body?.amount);
    if (!(amount > 0)) return fail(res, 400, "اكتب مبلغًا أكبر من صفر");
    const payment = await Payment.create({
      partyType: req.params.type,
      partyId: party._id,
      amount,
      note: String(req.body?.note ?? ""),
      createdBy: req.user._id,
    });
    await audit(req, "payment.create", `دفعة ${amount} — ${party.name}`);
    res.status(201).json({ status: "success", data: payment });
  } catch (err) {
    handle(res, next, err);
  }
});

router.post("/:type/:id/payments/:paymentId/cancel", async (req, res, next) => {
  try {
    if (!isAdmin(req)) return fail(res, 403, "هذا الإجراء للمدير فقط");
    if (!mongoose.isValidObjectId(req.params.paymentId))
      return fail(res, 400, "المعرف غير صالح");
    const payment = await Payment.findById(req.params.paymentId);
    if (!payment || payment.cancelledAt || String(payment.partyId) !== req.params.id)
      return fail(res, 404, "الدفعة غير موجودة");
    payment.cancelledAt = new Date();
    await payment.save();
    await audit(req, "payment.cancel", `ألغى دفعة ${payment.amount}`);
    res.json({ status: "success", data: null });
  } catch (err) {
    handle(res, next, err);
  }
});

export default router;
