import Setting from "../models/Setting.js";
import Supplier from "../models/Supplier.js";
import Category from "../models/Category.js";
import Item from "../models/Item.js";
import Move from "../models/Move.js";
import Customer from "../models/Customer.js";
import Payment from "../models/Payment.js";
import Warehouse from "../models/Warehouse.js";

export const REQUIRED = {
  settings: Setting,
  categories: Category,
  suppliers: Supplier,
  items: Item,
  moves: Move,
};
// غير موجودة في النسخ القديمة
export const OPTIONAL = {
  customers: Customer,
  payments: Payment,
  warehouses: Warehouse,
};
export const BACKUP_MODELS = { ...REQUIRED, ...OPTIONAL };

export async function buildBackup() {
  const backup = { version: 1, createdAt: new Date() };
  for (const [name, Model] of Object.entries(BACKUP_MODELS))
    backup[name] = await Model.find().lean();
  return backup;
}
