import jwt from "jsonwebtoken";
import User from "../models/User.js";

export function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  const production = process.env.NODE_ENV === "production" || process.env.VERCEL;
  if (secret && (!production || secret.length >= 16)) return secret;
  if (production) {
    throw new Error("متغير JWT_SECRET غير معرف أو أقصر من 16 حرفًا");
  }
  return "dev-only-secret-change-me";
}

export const signToken = (user) =>
  jwt.sign({ sub: String(user._id), role: user.role, v: user.tokenVersion ?? 0 }, getJwtSecret(), {
    expiresIn: process.env.JWT_EXPIRES_IN || "7d"
  });

const unauthorized = (res, message = "يجب تسجيل الدخول أولاً") =>
  res.status(401).json({ status: "fail", message });

export async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const [scheme, token] = header.split(" ");
    if (scheme !== "Bearer" || !token) return unauthorized(res);

    let payload;
    try {
      payload = jwt.verify(token, getJwtSecret());
    } catch {
      return unauthorized(res, "الجلسة منتهية، سجّل الدخول من جديد");
    }

    const user = await User.findById(payload.sub);
    if (!user) return unauthorized(res, "المستخدم غير موجود");

    if ((payload.v ?? 0) !== (user.tokenVersion ?? 0))
      return unauthorized(res, "الجلسة منتهية، سجّل الدخول من جديد");

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== "admin") {
    return res.status(403).json({ status: "fail", message: "هذا الإجراء للمدير فقط" });
  }
  next();
}
