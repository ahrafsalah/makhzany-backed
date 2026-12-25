import test from "node:test";
import assert from "node:assert/strict";
import { qtyIn, setQtyIn } from "../src/utils/stock.js";
import { publicItem, publicMove } from "../src/utils/access.js";
import { buildStatement } from "../src/utils/balances.js";

test("warehouse stock: old items are entirely in the main warehouse", () => {
  const item = { quantity: 10 };
  assert.equal(qtyIn(item), 10);
  setQtyIn(item, "b1", 4); // زيادة في الفرع
  assert.equal(item.quantity, 14);
  assert.equal(qtyIn(item), 10);
  setQtyIn(item, null, 6);
  assert.equal(item.quantity, 10);
  assert.equal(qtyIn(item, "b1"), 4);
  setQtyIn(item, "b1", 0);
  assert.deepEqual(item.branchStock, []);
  assert.equal(item.quantity, 6);
});

test("staff never receives cost figures", () => {
  const staff = { user: { role: "staff" } };
  assert.equal("costPrice" in publicItem({ costPrice: 5, sellPrice: 8 }, staff), false);
  const purchase = publicMove(
    { type: "in", reason: "purchase", total: 50, lines: [{ quantity: 1, unitPrice: 50, unitCost: 50, lineTotal: 50 }] },
    staff,
  );
  assert.equal(JSON.stringify(purchase).includes("50"), false);
  const sale = publicMove(
    { type: "out", reason: "sale", total: 80, lines: [{ quantity: 1, unitPrice: 80, unitCost: 50, lineTotal: 80 }] },
    staff,
  );
  assert.equal(sale.total, 80);
  assert.equal("unitCost" in sale.lines[0], false);
});

test("statement: opening balance, credit invoice, return and payment", () => {
  const s = buildStatement(
    { openingBalance: 100 },
    [
      { _id: 1, paymentMethod: "credit", reason: "sale", total: 200, paidAmount: 50, movedAt: "2026-01-02" },
      { _id: 2, paymentMethod: "credit", reason: "customer_return", total: 30, movedAt: "2026-01-03" },
      { _id: 3, paymentMethod: "cash", reason: "sale", total: 999, movedAt: "2026-01-03" },
      { _id: 4, paymentMethod: "credit", reason: "sale", total: 999, movedAt: "2026-01-03", cancelledAt: "x" },
    ],
    [{ _id: 5, amount: 70, paidAt: "2026-01-04" }],
  );
  assert.equal(s.balance, 150);
  assert.equal(s.rows.length, 3);
});
