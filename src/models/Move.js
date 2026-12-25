import mongoose from "mongoose";

export const REASONS = {
  in: {
    purchase: "شراء من مورد",
    customer_return: "مرتجع من عميل",
    opening_balance: "رصيد افتتاحي",
    production: "إنتاج / تصنيع",
    other: "أخرى",
  },
  out: {
    sale: "بيع",
    consumption: "استهلاك",
    damaged: "تالف",
    other: "أخرى",
  },
  adjust: {
    stocktake: "جرد",
  },
  transfer: {
    warehouse_transfer: "تحويل بين المخازن",
  },
};

const lineSchema = new mongoose.Schema(
  {
    item: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Item",
      required: [true, "الصنف مطلوب"],
    },
    quantity: {
      type: Number,
      required: [true, "الكمية مطلوبة"],
      min: [0, "الكمية لا يمكن أن تكون سالبة"],
    },
    previousQuantity: { type: Number, required: true, min: 0 },
    newQuantity: { type: Number, required: true, min: 0 },

    difference: { type: Number, required: true },
    unitPrice: { type: Number, default: 0, min: 0 },
    // تكلفة الوحدة وقت الحركة، لحساب الربح الحقيقي في التقارير
    unitCost: { type: Number, min: 0 },
    lineTotal: { type: Number, default: 0 },
  },
  { _id: false },
);

const moveSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: Object.keys(REASONS),
      required: [true, "نوع الحركة مطلوب"],
    },
    reason: {
      type: String,
      required: [true, "سبب الحركة مطلوب"],
      validate: {
        validator(value) {
          return Object.hasOwn(REASONS[this.type] || {}, value);
        },
        message: "السبب لا يتوافق مع نوع الحركة",
      },
    },

    invoiceNumber: { type: String, default: "", trim: true },
    counterparty: { type: String, default: "", trim: true },
    lines: {
      type: [lineSchema],
      validate: {
        validator: (lines) => lines.length > 0,
        message: "يجب أن تحتوي الحركة على صنف واحد على الأقل",
      },
    },

    subtotal: { type: Number, default: 0 },
    discountType: {
      type: String,
      enum: ["amount", "percent"],
      default: "amount",
    },
    discountValue: { type: Number, default: 0, min: 0 },
    discountAmount: { type: Number, default: 0, min: 0 },
    taxRate: { type: Number, default: 0, min: 0, max: 100 },
    taxAmount: { type: Number, default: 0, min: 0 },

    total: { type: Number, default: 0 },
    note: { type: String, default: "", trim: true },
    movedAt: { type: Date, default: Date.now },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },

    // null = المخزن الرئيسي
    warehouse: { type: mongoose.Schema.Types.ObjectId, ref: "Warehouse", default: null },
    toWarehouse: { type: mongoose.Schema.Types.ObjectId, ref: "Warehouse", default: null },

    partyId: { type: mongoose.Schema.Types.ObjectId, default: null },
    paymentMethod: { type: String, enum: ["cash", "credit"], default: "cash" },
    paidAmount: { type: Number, default: 0, min: 0 },

    // الحركة لا تُحذف، بل تُلغى وتبقى في السجل
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    cancelReason: { type: String, default: "", trim: true },
  },
  { timestamps: true },
);

moveSchema.index({ movedAt: -1 });
moveSchema.index({ "lines.item": 1, movedAt: -1 });
moveSchema.index({ invoiceNumber: 1 });
moveSchema.index({ partyId: 1 });

export default mongoose.model("Move", moveSchema);
