// نسخة احتياطية على القرص: npm run backup  (BACKUP_DIR, BACKUP_KEEP)
import "dotenv/config";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import mongoose from "mongoose";
import { connectDB } from "./config/db.js";
import { buildBackup } from "./utils/backup.js";

const dir = process.env.BACKUP_DIR || "backups";
const keep = Math.max(Number(process.env.BACKUP_KEEP) || 30, 1);

await connectDB(process.env.MONGODB_URI);
await mkdir(dir, { recursive: true });
const file = path.join(dir, `backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
await writeFile(file, JSON.stringify(await buildBackup()));
const old = (await readdir(dir))
  .filter((f) => /^backup-.*\.json$/.test(f))
  .sort()
  .slice(0, -keep);
await Promise.all(old.map((f) => rm(path.join(dir, f))));
await mongoose.disconnect();
console.log(`تم حفظ النسخة: ${file}`);
