import { AppError } from "../../utils/AppError.js";
import { workerLogger } from "../../utils/logger.js";
import { Worker } from "bullmq";
import {
  createRedisConnection,
  clearAdminCache,
} from "../../redis/redis.client.js";
import Payment from "./payment.model.js";
import { EventRegistration } from "../events/registration/event.registration.model.js";

import PDFDocument from "pdfkit";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";

const getS3Client = () => {
  return new S3Client({
    region: "auto",
    endpoint: `https://${process.env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
    },
  });
};

const drawDivider = (doc, y, left, right) => {
  doc
    .strokeColor("#e7e7e7")
    .lineWidth(1)
    .moveTo(left, y)
    .lineTo(right, y)
    .stroke();
};

const generateReceiptPdf = ({
  paymentId,
  date,
  userName,
  userEmail,
  purpose,
  amount,
}) =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 60 });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    try {
      const left = 60;
      const right = doc.page.width - 60;
      const contentWidth = right - left;

      // Header
      doc
        .font("Helvetica-Bold")
        .fontSize(16)
        .fillColor("#303030")
        .text("En-Passant", left, 60);
      doc
        .font("Helvetica")
        .fontSize(10.5)
        .fillColor("#777777")
        .text("ABES Engineering College, Ghaziabad, UP, India", left, 80);

      doc
        .font("Helvetica")
        .fontSize(18)
        .fillColor("#555555")
        .text("OFFICIAL RECEIPT", left, 62, {
          width: contentWidth,
          align: "right",
        });

      drawDivider(doc, 112, left, right);

      // Receipt Details
      let y = 130;
      doc
        .font("Helvetica-Bold")
        .fontSize(12)
        .fillColor("#555555")
        .text("Receipt Details", left, y);
      y += 22;

      doc
        .font("Helvetica-Bold")
        .fontSize(10.5)
        .fillColor("#303030")
        .text("Receipt ID: ", left, y, { continued: true })
        .font("Helvetica")
        .text(paymentId);
      y += 18;

      doc
        .font("Helvetica-Bold")
        .fontSize(10.5)
        .fillColor("#303030")
        .text("Date: ", left, y, { continued: true })
        .font("Helvetica")
        .text(date);
      y += 26;

      drawDivider(doc, y, left, right);
      y += 18;

      // Customer Information
      doc
        .font("Helvetica-Bold")
        .fontSize(12)
        .fillColor("#555555")
        .text("Customer Information", left, y);
      y += 22;

      const halfWidth = (contentWidth - 24) / 2;
      const nameText = `Name: ${userName}`;
      const emailText = `Email: ${userEmail || "-"}`;
      const customerRowHeight = Math.max(
        doc.font("Helvetica").fontSize(10.5).heightOfString(nameText, {
          width: halfWidth,
        }),
        doc.font("Helvetica").fontSize(10.5).heightOfString(emailText, {
          width: halfWidth,
        }),
      );

      doc
        .font("Helvetica-Bold")
        .fontSize(10.5)
        .fillColor("#303030")
        .text("Name: ", left, y, { width: halfWidth, continued: true })
        .font("Helvetica")
        .text(userName);

      doc
        .font("Helvetica-Bold")
        .fontSize(10.5)
        .fillColor("#303030")
        .text("Email: ", left + halfWidth + 24, y, {
          width: halfWidth,
          continued: true,
        })
        .font("Helvetica")
        .text(userEmail || "-");
      y += Math.max(28, customerRowHeight + 14);

      drawDivider(doc, y, left, right);
      y += 18;

      // Transaction Details table
      doc
        .font("Helvetica-Bold")
        .fontSize(12)
        .fillColor("#555555")
        .text("Transaction Details", left, y);
      y += 22;

      doc.rect(left, y, contentWidth, 26).fill("#e8e8e8");
      doc
        .font("Helvetica-Bold")
        .fontSize(10.5)
        .fillColor("#111111")
        .text("Description", left + 8, y + 7)
        .text("Price", left, y + 7, {
          width: contentWidth - 8,
          align: "right",
        });
      y += 26;

      const purposeHeight = doc
        .font("Helvetica")
        .fontSize(10.5)
        .heightOfString(purpose, { width: contentWidth * 0.72 });

      doc
        .font("Helvetica")
        .fontSize(10.5)
        .fillColor("#333333")
        .text(purpose, left + 8, y + 8, { width: contentWidth * 0.72 })
        .text(`Rs. ${amount}`, left, y + 8, {
          width: contentWidth - 8,
          align: "right",
        });
      y += Math.max(38, purposeHeight + 16);

      drawDivider(doc, y, left, right);
      y += 18;

      // Financial Summary
      doc
        .font("Helvetica-Bold")
        .fontSize(12)
        .fillColor("#555555")
        .text("Financial Summary", left, y);
      y += 22;

      doc
        .font("Helvetica-Bold")
        .fontSize(10.5)
        .fillColor("#303030")
        .text("Total Amount:", left + 6, y)
        .text(`Rs. ${amount}`, left, y, {
          width: contentWidth - 6,
          align: "right",
        });
      y += 20;

      drawDivider(doc, y, left, right);
      y += 10;

      doc
        .font("Helvetica-Bold")
        .fontSize(10.5)
        .fillColor("#303030")
        .text("Payment Status:", left + 6, y)
        .fillColor("#16a34a")
        .text("Success", left, y, {
          width: contentWidth - 6,
          align: "right",
        });
      y += 20;

      drawDivider(doc, y, left, right);
      y += 28;

      // Footer
      doc
        .font("Helvetica")
        .fontSize(10)
        .fillColor("#999999")
        .text(
          `© ${new Date().getFullYear()} En-Passant Chess Forum. All rights reserved.`,
          left,
          y,
          { width: contentWidth, align: "center" },
        );

      doc.end();
    } catch (err) {
      reject(err);
    }
  });

const processReceiptJob = async (job) => {
  const { name, data } = job;

  if (name === "generate-receipt") {
    const { paymentId } = data;

    const payment = await Payment.findById(paymentId)
      .populate("userId")
      .populate("eventId")
      .populate("registrationId");
    if (!payment) {
      throw new AppError(`Payment with ID ${paymentId} not found`, 404);
    }

    const user = payment.userId;
    if (!user) {
      throw new AppError(`User not found for payment ${paymentId}`, 404);
    }

    const isEvent =
      payment.purpose === "event" ||
      Boolean(payment.registrationId) ||
      Boolean(payment.eventId) ||
      payment.gatewayOrderId?.includes("event");

    let event = payment.eventId;
    if (!event && payment.registrationId) {
      const regId = payment.registrationId._id || payment.registrationId;
      const regDoc =
        await EventRegistration.findById(regId).populate("eventId");
      if (regDoc?.eventId) {
        event = regDoc.eventId;
      }
    }

    const eventTitle =
      event?.title ||
      payment.eventId?.title ||
      "ABES Chess Championship (ACC 2026)";

    const sectionName = payment.registrationId?.section
      ? `${payment.registrationId.section.charAt(0).toUpperCase() + payment.registrationId.section.slice(1)} Section`
      : "";

    const purposeText = isEvent
      ? `${eventTitle}${sectionName ? ` - ${sectionName}` : ""}`
      : "Recruitment Registration Fee";

    const pdfBuffer = await generateReceiptPdf({
      paymentId: payment.utr
        ? `${payment._id} (${payment.utr})`
        : payment._id.toString(),
      date: new Date(payment.createdAt).toLocaleDateString("en-IN", {
        year: "numeric",
        month: "short",
        day: "numeric",
      }),
      userName: user.userName || "Participant",
      userEmail: user.email || "",
      purpose: purposeText,
      amount: payment.amount / 100,
    });

    const backendUrl =
      process.env.BACKEND_URL ||
      (process.env.NODE_ENV === "production"
        ? "https://en-passant-backend.onrender.com"
        : `http://localhost:${process.env.PORT || 8080}`);
    const receiptLink = `${backendUrl.replace(/\/$/, "").replace(/\/api$/, "")}/api/payments/${payment._id}/receipt.pdf`;

    const s3Key = `receipts/receipt_${payment._id}.pdf`;

    const s3 = getS3Client();
    await s3.send(
      new PutObjectCommand({
        Bucket: process.env.R2_BUCKET_NAME,
        Key: s3Key,
        Body: pdfBuffer,
        ContentType: "application/pdf",
      }),
    );

    payment.receiptFile = undefined;
    payment.receiptS3Key = s3Key;
    payment.receiptUrl = receiptLink;
    await payment.save();

    if (payment.registrationId) {
      const regId = payment.registrationId._id || payment.registrationId;
      await EventRegistration.findByIdAndUpdate(regId, {
        receiptUrl: receiptLink,
      });
    }

    await clearAdminCache("admin:payments:*");

    workerLogger.log(
      `Successfully generated and uploaded receipt to R2 for payment ${payment._id}`,
    );

    import("../email/email.queue.js").then((module) => {
      module.enqueuePaymentSuccessEmail(
        user._id,
        user.email,
        user.userName,
        receiptLink,
        {
          pdfBase64: pdfBuffer.toString("base64"),
          isEvent: Boolean(isEvent),
          eventTitle: isEvent ? eventTitle : undefined,
          sectionName: isEvent ? sectionName : undefined,
          eventId:
            event?._id?.toString() ||
            payment.eventId?._id?.toString() ||
            payment.eventId?.toString() ||
            undefined,
          amount: payment.amount / 100,
          paymentId: payment._id.toString(),
        },
      );
    });
  }
};

export const initReceiptWorker = () => {
  const receiptWorker = new Worker("receipt-queue", processReceiptJob, {
    connection: createRedisConnection(),
    concurrency: 2,
  });

  receiptWorker.on("completed", (job) => {
    workerLogger.log(`Receipt job ${job.id} completed successfully.`);
  });

  receiptWorker.on("failed", (job, err) => {
    workerLogger.error(`Receipt job ${job?.id} failed:`, err);
  });

  workerLogger.log("Receipt worker initialized");
};
