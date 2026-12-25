import { Router } from "express";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";
import rateLimit from "express-rate-limit";
import User from "../models/User.js";
import { requireAuth, requireAdmin, signToken } from "../middleware/auth.js";
import { fail } from "../utils/http.js";
import { audit } from "../utils/audit.js";
import { isOwner, withOwnerFlag } from "../utils/owner.js";

const router = Router();
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { status: "fail", message: "محاولات كثيرة، حاول بعد قليل" },
});

function validateCredentials({ name, email, password }, { needName }) {
  if (needName && (typeof name !== "string" || name.trim().length < 2))
    return "الاسم مطلوب (حرفين على الأقل)";
  if (typeof email !== "string" || !/^\S+@\S+\.\S+$/.test(email.trim()))
    return "البريد الإلكتروني غير صالح";
  if (typeof password !== "string" || password.length < 8)
    return "كلمة المرور يجب ألا تقل عن 8 أحرف";
  return null;
}

router.get("/status", async (req, res, next) => {
  try {
    res.json({
      status: "success",
      data: { hasUsers: (await User.estimatedDocumentCount()) > 0 },
    });
  } catch (err) {
    next(err);
  }
});

router.post("/setup", loginLimiter, async (req, res, next) => {
  try {
    if ((await User.estimatedDocumentCount()) > 0)
      return fail(res, 403, "تم إعداد النظام بالفعل");
    const error = validateCredentials(req.body || {}, { needName: true });
    if (error) return fail(res, 400, error);

    const { name, email, password } = req.body;
    const user = await User.create({
      name: name.trim(),
      email: email.trim(),
      passwordHash: await bcrypt.hash(password, 10),
      role: "admin",
    });
    res
      .status(201)
      .json({ status: "success", data: { token: signToken(user), user: await withOwnerFlag(user) } });
  } catch (err) {
    next(err);
  }
});

router.post("/login", loginLimiter, async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (typeof email !== "string" || typeof password !== "string")
      return fail(res, 400, "البريد وكلمة المرور مطلوبان");

    const user = await User.findOne({
      email: email.trim().toLowerCase(),
    }).select("+passwordHash");
    const ok = user && (await bcrypt.compare(password, user.passwordHash));
    if (!ok) return fail(res, 401, "البريد أو كلمة المرور غير صحيحة");

    await audit({ user }, "login", "تسجيل دخول للنظام");
    res.json({ status: "success", data: { token: signToken(user), user: await withOwnerFlag(user) } });
  } catch (err) {
    next(err);
  }
});

router.get("/me", requireAuth, async (req, res, next) => {
  try {
    res.json({ status: "success", data: await withOwnerFlag(req.user) });
  } catch (err) {
    next(err);
  }
});

router.put("/password", requireAuth, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (typeof newPassword !== "string" || newPassword.length < 8)
      return fail(res, 400, "كلمة المرور الجديدة يجب ألا تقل عن 8 أحرف");

    const user = await User.findById(req.user._id).select("+passwordHash");
    if (
      !(await bcrypt.compare(String(currentPassword ?? ""), user.passwordHash))
    )
      return fail(res, 400, "كلمة المرور الحالية غير صحيحة");

    user.passwordHash = await bcrypt.hash(newPassword, 10);
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();
    await audit(req, "password", "غيّر كلمة مروره");
    res.json({
      status: "success",
      message: "تم تغيير كلمة المرور",
      data: { token: signToken(user) },
    });
  } catch (err) {
    next(err);
  }
});

router.get("/users", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const users = await User.find().sort({ createdAt: 1 });
    const data = await Promise.all(users.map(withOwnerFlag));
    res.json({ status: "success", results: data.length, data });
  } catch (err) {
    next(err);
  }
});

router.post("/users", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const error = validateCredentials(req.body || {}, { needName: true });
    if (error) return fail(res, 400, error);

    const { name, email, password, role } = req.body;
    const user = await User.create({
      name: name.trim(),
      email: email.trim(),
      passwordHash: await bcrypt.hash(password, 10),
      role: role === "admin" ? "admin" : "staff",
    });
    await audit(req, "user.create", `أضاف المستخدم ${user.name}`);
    res.status(201).json({ status: "success", data: user });
  } catch (err) {
    next(err);
  }
});

router.put("/users/:id/password", requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const { password } = req.body || {};
    if (typeof password !== "string" || password.length < 8)
      return fail(res, 400, "كلمة المرور يجب ألا تقل عن 8 أحرف");
    if (!mongoose.isValidObjectId(req.params.id))
      return fail(res, 400, "معرف المستخدم غير صالح");
    if (String(req.user._id) === req.params.id)
      return fail(res, 400, "غيّر كلمة مرورك من قسم حسابي");
    const user = await User.findById(req.params.id);
    if (!user) return fail(res, 404, "المستخدم غير موجود");
    if (await isOwner(user))
      return fail(res, 403, "لا يمكن تغيير كلمة مرور صاحب الحساب");
    user.passwordHash = await bcrypt.hash(password, 10);
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();
    await audit(req, "user.password", `أعاد تعيين كلمة مرور ${user.name}`);
    res.json({ status: "success", data: null });
  } catch (err) {
    next(err);
  }
});

router.delete(
  "/users/:id",
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id))
        return fail(res, 400, "معرف المستخدم غير صالح");
      if (String(req.user._id) === req.params.id)
        return fail(res, 400, "لا يمكنك حذف حسابك الحالي");
      const target = await User.findById(req.params.id);
      if (await isOwner(target))
        return fail(res, 403, "لا يمكن حذف صاحب الحساب");
      const user = await User.findByIdAndDelete(req.params.id);
      if (!user) return fail(res, 404, "المستخدم غير موجود");
      await audit(req, "user.delete", `حذف المستخدم ${user.name}`);
      res.json({ status: "success", data: null });
    } catch (err) {
      next(err);
    }
  },
);

export default router;
