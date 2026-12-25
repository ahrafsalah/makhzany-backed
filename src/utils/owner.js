import User from "../models/User.js";

/** صاحب الحساب = أقدم مدير (الذي أنشأ النظام) */
export async function isOwner(user) {
  if (user?.role !== "admin") return false;
  const [owner] = await User.find({ role: "admin" }).sort({ createdAt: 1, _id: 1 }).limit(1);
  return String(owner?._id) === String(user._id);
}

export async function requireOwner(req, res, next) {
  try {
    if (await isOwner(req.user)) return next();
    res.status(403).json({ status: "fail", message: "هذا الإجراء لصاحب الحساب فقط" });
  } catch (err) {
    next(err);
  }
}

export const withOwnerFlag = async (user) => ({
  ...user.toJSON(),
  isOwner: await isOwner(user),
});
