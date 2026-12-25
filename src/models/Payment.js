import mongoose from "mongoose";

const schema = new mongoose.Schema(
  {
    partyType: { type: String, enum: ["customer", "supplier"], required: true },
    partyId: { type: mongoose.Schema.Types.ObjectId, required: true },
    amount: { type: Number, required: true, min: 0.001 },
    paidAt: { type: Date, default: Date.now },
    note: { type: String, default: "", trim: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    cancelledAt: { type: Date, default: null },
  },
  { timestamps: true },
);
schema.index({ partyId: 1, paidAt: -1 });

export default mongoose.model("Payment", schema);
