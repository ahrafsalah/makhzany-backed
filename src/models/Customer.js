import mongoose from "mongoose";

const schema = new mongoose.Schema(
  {
    name: { type: String, required: [true, "اسم العميل مطلوب"], trim: true, unique: true, maxlength: 100 },
    phone: { type: String, default: "", trim: true },
    openingBalance: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export default mongoose.model("Customer", schema);
