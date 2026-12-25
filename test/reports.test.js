import test from "node:test";
import assert from "node:assert/strict";
import { startOfZonedDay, zonedParts } from "../src/utils/dates.js";
import { buildPeriodReport, periodDays } from "../src/utils/periodReport.js";

test("day boundaries follow Cairo, in winter and summer time", () => {
  assert.equal(startOfZonedDay("2026-12-23").toISOString(), "2026-12-22T22:00:00.000Z");
  assert.equal(startOfZonedDay("2026-07-01").toISOString(), "2026-06-30T21:00:00.000Z");
  assert.equal(zonedParts(new Date("2026-12-22T23:30:00Z")).day, "2026-12-23");
});

test("period ranges: week starts Saturday, month and year roll over", () => {
  assert.deepEqual(periodDays("week", "2026-12-23"), { start: "2026-12-19", end: "2026-12-26" });
  assert.deepEqual(periodDays("week", "2026-12-19"), { start: "2026-12-19", end: "2026-12-26" });
  assert.deepEqual(periodDays("week", "2026-12-18"), { start: "2026-12-12", end: "2026-12-19" });
  assert.deepEqual(periodDays("month", "2026-12-23"), { start: "2026-12-01", end: "2027-01-01" });
  assert.deepEqual(periodDays("year", "2026-12-23"), { start: "2026-01-01", end: "2027-01-01" });
});

const item = { _id: "i1", name: "سكر", unit: "كيس", costPrice: 99 };
const move = (type, reason, lines, extra = {}) => ({
  type,
  reason,
  lines: lines.map((l) => ({ item, ...l })),
  movedAt: new Date("2026-12-23T10:00:00Z"),
  ...extra,
});

test("report totals: profit uses recorded cost, discount and tax are separated", () => {
  const r = buildPeriodReport("day", periodDays("day", "2026-12-23"), [
    move("out", "sale", [{ quantity: 2, unitCost: 30, lineTotal: 100 }], {
      subtotal: 100, discountAmount: 10, taxAmount: 12.6, total: 102.6,
    }),
    move("in", "purchase", [{ quantity: 5, unitCost: 30, lineTotal: 150 }]),
    move("out", "damaged", [{ quantity: 1, unitCost: 30, lineTotal: 36 }]),
    move("adjust", "stocktake", [{ quantity: 4, difference: -1, unitCost: 30, lineTotal: -30 }]),
  ]);
  assert.equal(r.totals.netSales, 90);
  assert.equal(r.totals.cogs, 60);
  assert.equal(r.totals.grossProfit, 30);
  assert.equal(r.totals.purchases, 150);
  assert.equal(r.totals.losses, 30);
  assert.equal(r.totals.stocktakeShortage, 30);
  assert.equal(r.totals.unitsOut, 3);
  assert.equal(r.totals.estimatedCost, false);
  assert.equal(r.topProducts[0].revenue, 90);
  assert.equal(r.series.length, 24);
  assert.equal(r.series[12].netSales, 90); // 10:00Z = 12:00 بالقاهرة
});

test("old sales without a recorded cost fall back to the current price and are flagged", () => {
  const r = buildPeriodReport("month", periodDays("month", "2026-12-23"), [
    move("out", "sale", [{ quantity: 1, lineTotal: 120 }], { subtotal: 120, total: 120 }),
  ]);
  assert.equal(r.totals.cogs, 99);
  assert.equal(r.totals.estimatedCost, true);
  assert.equal(r.series.length, 31);
});
