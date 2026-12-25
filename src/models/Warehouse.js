import mongoose from "mongoose";

// "المخزن الرئيسي" ضمني (بدون مستند)، وهذه هي المخازن/الفروع الإضافية
const schema = new mongoose.Schema(
  {
    name: { type: String, required: [true, "اسم المخزن مطلوب"], trim: true, unique: true, maxlength: 60 },
  },
  { timestamps: true },
);

export default mongoose.model("Warehouse", schema);
