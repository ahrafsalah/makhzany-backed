const round = (n) => Math.round(n * 1000) / 1000;

/**
 * كشف حساب عميل أو مورد. الرصيد الموجب = مبلغ مستحق
 * (على العميل لنا، أو علينا للمورد).
 */
export function buildStatement(party, moves, payments) {
  const rows = [];
  for (const m of moves) {
    if (m.cancelledAt || m.paymentMethod !== "credit") continue;
    const isReturn = m.reason === "customer_return";
    const amount = isReturn ? -m.total : m.total - (m.paidAmount || 0);
    rows.push({
      id: String(m._id),
      kind: isReturn ? "return" : "invoice",
      date: m.movedAt,
      reference: m.invoiceNumber || "",
      total: m.total,
      paid: m.paidAmount || 0,
      amount: round(amount),
    });
  }
  for (const p of payments) {
    if (p.cancelledAt) continue;
    rows.push({
      id: String(p._id),
      kind: "payment",
      date: p.paidAt,
      reference: p.note || "",
      amount: round(-p.amount),
    });
  }
  rows.sort((a, b) => new Date(a.date) - new Date(b.date));
  let balance = party.openingBalance || 0;
  for (const row of rows) {
    balance = round(balance + row.amount);
    row.balance = balance;
  }
  return { opening: party.openingBalance || 0, balance: round(balance), rows };
}
