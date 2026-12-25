import AuditLog from "../models/AuditLog.js";

/** فشل كتابة السجل لا يُفشل العملية التي تمت بالفعل */
export async function audit(req, action, summary = "") {
  try {
    await AuditLog.create({
      user: req.user?._id,
      userName: req.user?.name ?? "",
      action,
      summary,
    });
  } catch (err) {
    console.error("audit:", err.message);
  }
}
