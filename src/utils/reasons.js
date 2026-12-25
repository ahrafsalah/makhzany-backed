// ما يقبله كل سبب من بيانات. يطابق REASON_FORM في الواجهة.
const PRICED = ["in:purchase", "in:customer_return", "out:sale"];
const WITH_PARTY = [...PRICED, "out:consumption", "out:other"];

export const reasonRules = (type, reason) => {
  const key = `${type}:${reason}`;
  return {
    priced: PRICED.includes(key),
    party: WITH_PARTY.includes(key),
    reference: PRICED.includes(key),
    atSellPrice: key === "out:sale" || key === "in:customer_return",
  };
};
