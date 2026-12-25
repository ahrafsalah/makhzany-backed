import { addDays, zonedParts } from "./dates.js";

export const PERIODS = ["day", "week", "month", "year"];

const round = (n) => Math.round(n * 1000) / 1000;
const firstOfMonth = (y, m) =>
  new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);

/** حدود الفترة (أيام تقويمية) التي يقع فيها التاريخ. الأسبوع يبدأ السبت. */
export function periodDays(period, day) {
  const d = new Date(`${day}T00:00:00Z`);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();

  if (period === "day") return { start: day, end: addDays(day, 1) };
  if (period === "week") {
    const start = addDays(day, -((d.getUTCDay() + 1) % 7));
    return { start, end: addDays(start, 7) };
  }
  if (period === "month")
    return { start: firstOfMonth(y, m), end: firstOfMonth(y, m + 1) };
  return { start: `${y}-01-01`, end: `${y + 1}-01-01` };
}

function makeBuckets(period, { start, end }) {
  if (period === "day")
    return Array.from({ length: 24 }, (_, h) => String(h));
  if (period === "year")
    return Array.from(
      { length: 12 },
      (_, i) => `${start.slice(0, 4)}-${String(i + 1).padStart(2, "0")}`,
    );
  const keys = [];
  for (let d = start; d < end; d = addDays(d, 1)) keys.push(d);
  return keys;
}

const bucketKey = (period, date) => {
  const p = zonedParts(date);
  if (period === "day") return String(p.hour);
  return period === "year" ? p.month : p.day;
};

const emptyTotals = () => ({
  movesCount: 0,
  salesCount: 0,
  salesSubtotal: 0,
  discounts: 0,
  netSales: 0,
  tax: 0,
  salesTotal: 0,
  cogs: 0,
  grossProfit: 0,
  purchases: 0,
  customerReturns: 0,
  losses: 0,
  stocktakeShortage: 0,
  stocktakeSurplus: 0,
  unitsIn: 0,
  unitsOut: 0,
  creditSales: 0,
  estimatedCost: false,
});

/**
 * يبني تقرير الفترة من الحركات.
 * moves: مستندات lean مع lines.item و createdBy بعد populate.
 */
export function buildPeriodReport(period, range, moves) {
  const totals = emptyTotals();
  const series = new Map(
    makeBuckets(period, range).map((key) => [
      key,
      { key, netSales: 0, grossProfit: 0, purchases: 0, unitsIn: 0, unitsOut: 0 },
    ]),
  );
  const reasons = new Map();
  const products = new Map();
  const users = new Map();

  for (const move of moves) {
    const bucket = series.get(bucketKey(period, move.movedAt));
    const isSale = move.type === "out" && move.reason === "sale";
    totals.movesCount += 1;

    // للحركات القديمة التي لم تُسجَّل فيها التكلفة نستخدم سعر الشراء الحالي
    const costOf = (line) => {
      if (line.unitCost != null) return line.unitCost;
      totals.estimatedCost = true;
      return line.item?.costPrice ?? 0;
    };

    let value = 0;
    let units = 0;
    let cost = 0;

    const netSales = isSale
      ? (move.subtotal || 0) - (move.discountAmount || 0)
      : 0;
    // نوزّع خصم الفاتورة على سطورها حتى يطابق مجموع الأصناف صافي المبيعات
    const discountRatio =
      isSale && move.subtotal ? netSales / move.subtotal : 1;

    for (const line of move.lines) {
      // التحويل ينقل الرصيد فقط: لا مبيعات ولا وحدات داخلة أو خارجة
      if (move.type === "transfer") {
        value += line.quantity * costOf(line);
        units += line.quantity;
        continue;
      }
      if (move.type === "adjust") {
        const delta = line.difference * costOf(line);
        if (delta < 0) totals.stocktakeShortage += -delta;
        else totals.stocktakeSurplus += delta;
        value += delta;
        units += line.difference;
        continue;
      }

      value += line.lineTotal;
      units += line.quantity;

      if (move.type === "in") {
        totals.unitsIn += line.quantity;
        if (bucket) bucket.unitsIn += line.quantity;
        continue;
      }

      totals.unitsOut += line.quantity;
      if (bucket) bucket.unitsOut += line.quantity;

      // المبيعات وكل خروج آخر تُقاس خسارته/تكلفته بسعر الشراء
      const lineCost = line.quantity * costOf(line);
      cost += lineCost;

      if (isSale) {
        const id = String(line.item?._id ?? "deleted");
        const p = products.get(id) || {
          id,
          name: line.item?.name ?? "صنف محذوف",
          unit: line.item?.unit ?? "",
          quantity: 0,
          revenue: 0,
          profit: 0,
        };
        const revenue = line.lineTotal * discountRatio;
        p.quantity += line.quantity;
        p.revenue += revenue;
        p.profit += revenue - lineCost;
        products.set(id, p);
      }
    }

    if (isSale) {
      totals.salesCount += 1;
      totals.salesSubtotal += move.subtotal || 0;
      totals.discounts += move.discountAmount || 0;
      totals.netSales += netSales;
      totals.tax += move.taxAmount || 0;
      totals.salesTotal += move.total || 0;
      if (move.paymentMethod === "credit")
        totals.creditSales += (move.total || 0) - (move.paidAmount || 0);
      totals.cogs += cost;
      if (bucket) {
        bucket.netSales += netSales;
        bucket.grossProfit += netSales - cost;
      }
      value = move.total || 0;
    } else if (move.type === "out") {
      if (move.reason === "damaged" || move.reason === "consumption")
        totals.losses += cost;
      value = cost;
    } else if (move.type === "in") {
      if (move.reason === "purchase") {
        totals.purchases += value;
        if (bucket) bucket.purchases += value;
      }
      if (move.reason === "customer_return") totals.customerReturns += value;
    }

    const reasonKey = `${move.type}|${move.reason}`;
    const r = reasons.get(reasonKey) || {
      type: move.type,
      reason: move.reason,
      count: 0,
      units: 0,
      value: 0,
    };
    r.count += 1;
    r.units += units;
    r.value += value;
    reasons.set(reasonKey, r);

    const userId = String(move.createdBy?._id ?? "unknown");
    const u = users.get(userId) || {
      id: userId,
      name: move.createdBy?.name ?? "غير مسجل",
      count: 0,
      sales: 0,
    };
    u.count += 1;
    if (isSale) u.sales += move.total || 0;
    users.set(userId, u);
  }

  totals.grossProfit = totals.netSales - totals.cogs;

  const clean = (obj) =>
    Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [
        k,
        typeof v === "number" ? round(v) : v,
      ]),
    );

  return {
    totals: clean(totals),
    series: [...series.values()].map(clean),
    byReason: [...reasons.values()]
      .map(clean)
      .sort((a, b) => a.type.localeCompare(b.type) || b.value - a.value),
    topProducts: [...products.values()]
      .map(clean)
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 10),
    byUser: [...users.values()].map(clean).sort((a, b) => b.count - a.count),
  };
}
