// item.quantity هو الإجمالي. أرصدة الفروع فقط تُخزَّن في branchStock،
// والباقي هو رصيد المخزن الرئيسي، فلا تحتاج البيانات القديمة أي ترحيل.
const round = (n) => Math.round(n * 1000) / 1000;

const branchTotal = (item) =>
  (item.branchStock ?? []).reduce((sum, b) => sum + b.quantity, 0);

export function qtyIn(item, warehouseId = null) {
  if (!warehouseId) return round(item.quantity - branchTotal(item));
  const row = (item.branchStock ?? []).find(
    (b) => String(b.warehouse) === String(warehouseId),
  );
  return row?.quantity ?? 0;
}

export function setQtyIn(item, warehouseId, quantity) {
  const delta = round(quantity - qtyIn(item, warehouseId));
  if (warehouseId) {
    const rows = (item.branchStock ?? []).filter(
      (b) => String(b.warehouse) !== String(warehouseId),
    );
    if (quantity > 0) rows.push({ warehouse: warehouseId, quantity: round(quantity) });
    item.branchStock = rows;
  }
  item.quantity = round(item.quantity + delta);
}
