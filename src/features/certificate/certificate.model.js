import mongoose from "mongoose";

const certificateSchema = new mongoose.Schema(
  {
    eventId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Event",
      required: true,
    },
    registrationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "EventRegistration",
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    participantName: {
      type: String,
      required: true,
      trim: true,
    },
    isCustomName: {
      type: Boolean,
      default: false,
    },
    nameChangeCount: {
      type: Number,
      default: 0,
    },
    generationCount: {
      type: Number,
      default: 0,
    },
    section: {
      type: String,
      default: "open",
      trim: true,
      lowercase: true,
    },
    bracket: {
      type: String,
      default: "open",
      trim: true,
      lowercase: true,
    },
    s3Key: {
      type: String,
      default: null,
    },
    status: {
      type: String,
      enum: ["pending", "generated", "failed"],
      default: "pending",
    },
    generatedAt: {
      type: Date,
      default: null,
    },
    lastError: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  },
);

certificateSchema.index({ registrationId: 1, userId: 1 }, { unique: true });
certificateSchema.index({ userId: 1, status: 1 });
certificateSchema.index({ eventId: 1, status: 1 });

const Certificate = mongoose.model("Certificate", certificateSchema);

export default Certificate;
