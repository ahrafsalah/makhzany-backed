export const isAdmin = (req) => req.user?.role === "admin";

const plain = (doc) => (doc?.toObject ? doc.toObject() : doc);

/** يحذف التكلفة من الصنف قبل إرساله للموظف */
export function publicItem(doc, req) {
  if (isAdmin(req)) return doc;
  const { costPrice, stockValue, ...rest } = plain(doc);
  return rest;
}

/** سعر البيع يظهر للموظف، أما التكلفة وأسعار الشراء والجرد فلا */
export function publicMove(doc, req) {
  if (isAdmin(req) || !doc) return doc;
  const move = plain(doc);
  const showPrices = move.type === "out" && move.reason === "sale";
  const lines = move.lines.map(({ unitCost, unitPrice, lineTotal, ...line }) =>
    showPrices ? { ...line, unitPrice, lineTotal } : line,
  );
  if (showPrices) return { ...move, lines };
  const { subtotal, total, paidAmount, ...rest } = move;
  return { ...rest, lines };
}
