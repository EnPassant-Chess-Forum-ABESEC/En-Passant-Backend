import { existsSync } from "fs";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import PDFDocument from "pdfkit";
import { Worker } from "bullmq";
import { createClerkClient } from "@clerk/express";

import { createRedisConnection } from "../../redis/redis.client.js";
import { workerLogger } from "../../utils/logger.js";
import { AppError } from "../../utils/AppError.js";
import * as eventRepo from "../events/event.repository.js";
import * as userRepo from "../users/user.repository.js";
import * as eventRegRepo from "../events/registration/event.registration.repository.js";
import * as certRepo from "./certificate.repository.js";
import { formatParticipantName } from "./certificate.service.js";
import { uploadCertificatePdf } from "./certificate.r2.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const TEMPLATE_DIR = path.join(__dirname, "template");
const FONTS_DIR = path.join(TEMPLATE_DIR, "fonts");

const PAGE_WIDTH = 1450;
const PAGE_HEIGHT = 1024;

const SIGNATORIES = [
  { name: "ANKUR DIXIT", role: "FACULTY COORDINATOR", centerX: PAGE_WIDTH * 0.2271 },
  { name: "PROF. (DR.) AMITA TRIPATHI", role: "DSW", centerX: PAGE_WIDTH * 0.501 },
  { name: "PROF. (DR.) ALOK CHAUHAN", role: "DIRECTOR", centerX: PAGE_WIDTH * 0.7822 },
];

let cachedBgBuffer = null;
let clerkClient = null;

const getClerkClient = () => {
  if (!clerkClient && process.env.CLERK_SECRET_KEY) {
    clerkClient = createClerkClient({
      secretKey: process.env.CLERK_SECRET_KEY,
    });
  }
  return clerkClient;
};

const getBackgroundBuffer = async () => {
  if (!cachedBgBuffer) {
    cachedBgBuffer = await fs.readFile(
      path.join(TEMPLATE_DIR, "certificate_background.png"),
    );
  }
  return cachedBgBuffer;
};

const registerCertificateFonts = (doc) => {
  const mediumPath = path.join(FONTS_DIR, "Cinzel-Medium.ttf");
  const semiBoldPath = path.join(FONTS_DIR, "Cinzel-SemiBold.ttf");
  const boldPath = path.join(FONTS_DIR, "Cinzel-Bold.ttf");

  if (
    existsSync(mediumPath) &&
    existsSync(semiBoldPath) &&
    existsSync(boldPath)
  ) {
    doc.registerFont("Cinzel-Medium", mediumPath);
    doc.registerFont("Cinzel-SemiBold", semiBoldPath);
    doc.registerFont("Cinzel-Bold", boldPath);
    return {
      medium: "Cinzel-Medium",
      semiBold: "Cinzel-SemiBold",
      bold: "Cinzel-Bold",
    };
  }

  return {
    medium: "Times-Roman",
    semiBold: "Times-Bold",
    bold: "Times-Bold",
  };
};

const getNameStyle = (name) => {
  const length = name.length;
  if (length > 38) return { fontSize: 25, charSpacing: 0.5, wordSpacing: 3.5 };
  if (length > 28) return { fontSize: 31, charSpacing: 0.93, wordSpacing: 4.34 };
  if (length > 20) return { fontSize: 38, charSpacing: 1.52, wordSpacing: 5.32 };
  return { fontSize: 46, charSpacing: 2.3, wordSpacing: 6.44 };
};

const resolveParticipantDisplayName = async (user) => {
  const dbName = String(user?.userName || "")
    .trim()
    .replace(/\s+/g, " ");

  if (dbName && dbName !== "Unnamed User" && /\s/.test(dbName)) {
    return dbName;
  }

  if (user?.clerkId) {
    try {
      const client = getClerkClient();
      if (client) {
        const clerkUser = await client.users.getUser(user.clerkId);
        const fullName = [clerkUser?.firstName, clerkUser?.lastName]
          .filter(Boolean)
          .join(" ")
          .trim()
          .replace(/\s+/g, " ");
        if (fullName) {
          return formatParticipantName(fullName) || "Participant";
        }
      }
    } catch {
      // Fall back to formatted dbName if Clerk lookup fails
    }
  }

  return formatParticipantName(dbName) || "Participant";
};

const formatCategory = (section, bracket) => {
  const secRaw = String(section || "open").trim().toLowerCase();
  const brkRaw = String(bracket || "open").trim().toLowerCase();

  const secLabel =
    secRaw === "womens" || secRaw === "women"
      ? "Women's"
      : secRaw === "interclub" || secRaw === "inter-club"
        ? "Inter-Club"
        : secRaw.toUpperCase();

  if (
    !brkRaw ||
    brkRaw === secRaw ||
    ((secRaw === "womens" || secRaw === "women") && brkRaw === "open")
  ) {
    return secLabel.toUpperCase();
  }

  return `${secLabel} (${brkRaw})`.toUpperCase();
};

const generateCertificatePdf = ({ name, category, bgBuffer }) =>
  new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: [PAGE_WIDTH, PAGE_HEIGHT],
      margin: 0,
    });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    try {
      const fonts = registerCertificateFonts(doc);

      doc.image(bgBuffer, 0, 0, { width: PAGE_WIDTH, height: PAGE_HEIGHT });

      // Main heading: ACC
      doc
        .font(fonts.bold)
        .fontSize(104)
        .fillColor("#4d030e")
        .text("ACC", 0, PAGE_HEIGHT * 0.218, {
          width: PAGE_WIDTH,
          align: "center",
          characterSpacing: 4.16,
        });

      // Championship title
      doc
        .font(fonts.medium)
        .fontSize(37)
        .fillColor("#9e5d47")
        .text("ABES CHESS CHAMPIONSHIP 2026", 0, PAGE_HEIGHT * 0.331, {
          width: PAGE_WIDTH,
          align: "center",
          characterSpacing: 1.11,
        });

      // Certificate heading
      doc
        .font(fonts.bold)
        .fontSize(46)
        .fillColor("#4b040f")
        .text("CERTIFICATE OF PARTICIPATION", 0, PAGE_HEIGHT * 0.386, {
          width: PAGE_WIDTH,
          align: "center",
          characterSpacing: 1.61,
        });

      // Presentation label
      doc
        .font(fonts.bold)
        .fontSize(22)
        .fillColor("#111111")
        .text("PRESENTED TO", 0, PAGE_HEIGHT * 0.47, {
          width: PAGE_WIDTH,
          align: "center",
          characterSpacing: 1.1,
        });

      // Participant name (centered inside its dedicated container box)
      const displayName = String(name || "PARTICIPANT")
        .trim()
        .toUpperCase();
      const nameStyle = getNameStyle(displayName);
      const nameBoxWidth = PAGE_WIDTH * 0.76;
      const nameBoxX = (PAGE_WIDTH - nameBoxWidth) / 2;
      const nameBoxTop = PAGE_HEIGHT * 0.51;
      const nameBoxHeight = PAGE_HEIGHT * 0.088;

      const nameHeight = doc
        .font(fonts.bold)
        .fontSize(nameStyle.fontSize)
        .heightOfString(displayName, {
          width: nameBoxWidth,
          align: "center",
          characterSpacing: nameStyle.charSpacing,
          wordSpacing: nameStyle.wordSpacing,
        });

      const nameY = nameBoxTop + Math.max(0, (nameBoxHeight - nameHeight) / 2);

      doc
        .font(fonts.bold)
        .fontSize(nameStyle.fontSize)
        .fillColor("#4b040f")
        .text(displayName, nameBoxX, nameY, {
          width: nameBoxWidth,
          align: "center",
          characterSpacing: nameStyle.charSpacing,
          wordSpacing: nameStyle.wordSpacing,
        });

      // Achievement statement (inline bold category on line 1)
      const stmtY = PAGE_HEIGHT * 0.608;
      const stmtSize = 21.5;
      const stmtSpacing = stmtSize * 0.035;
      const stmtLineStep = stmtSize * 1.56;

      const part1 = "FOR PARTICIPATING IN THE ";
      const part2 = String(category || "OPEN").toUpperCase();
      const part3 = " CATEGORY AT ACC '26,";

      const w1 = doc
        .font(fonts.semiBold)
        .fontSize(stmtSize)
        .widthOfString(part1, { characterSpacing: stmtSpacing });
      const w2 = doc
        .font(fonts.bold)
        .fontSize(stmtSize)
        .widthOfString(part2, { characterSpacing: stmtSpacing });
      const w3 = doc
        .font(fonts.semiBold)
        .fontSize(stmtSize)
        .widthOfString(part3, { characterSpacing: stmtSpacing });
      const line1X = (PAGE_WIDTH - (w1 + w2 + w3)) / 2;

      doc.fillColor("#111111");
      doc
        .font(fonts.semiBold)
        .fontSize(stmtSize)
        .text(part1, line1X, stmtY, {
          characterSpacing: stmtSpacing,
          wordSpacing: 0,
          lineBreak: false,
        });
      doc
        .font(fonts.bold)
        .fontSize(stmtSize)
        .text(part2, line1X + w1, stmtY, {
          characterSpacing: stmtSpacing,
          wordSpacing: 0,
          lineBreak: false,
        });
      doc
        .font(fonts.semiBold)
        .fontSize(stmtSize)
        .text(part3, line1X + w1 + w2, stmtY, {
          characterSpacing: stmtSpacing,
          wordSpacing: 0,
          lineBreak: false,
        });

      doc
        .font(fonts.semiBold)
        .fontSize(stmtSize)
        .text(
          "ORGANIZED BY THE EN-PASSANT CHESS FORUM OF ABES ENGINEERING",
          0,
          stmtY + stmtLineStep,
          {
            width: PAGE_WIDTH,
            align: "center",
            characterSpacing: stmtSpacing,
            wordSpacing: 0,
          },
        );

      doc
        .font(fonts.semiBold)
        .fontSize(stmtSize)
        .text(
          "COLLEGE, HELD ON 22ND AND 24TH NOVEMBER 2026.",
          0,
          stmtY + stmtLineStep * 2,
          {
            width: PAGE_WIDTH,
            align: "center",
            characterSpacing: stmtSpacing,
            wordSpacing: 0,
          },
        );

      // Footer signatories
      const footerWidth = PAGE_WIDTH * 0.27;
      const footerTop = PAGE_HEIGHT * 0.852;

      for (const signatory of SIGNATORIES) {
        const blockX = signatory.centerX - footerWidth / 2;
        doc
          .font(fonts.bold)
          .fontSize(19.5)
          .fillColor("#111111")
          .text(signatory.name, blockX, footerTop, {
            width: footerWidth,
            align: "center",
            characterSpacing: 0.585,
          });

        doc
          .font(fonts.bold)
          .fontSize(16)
          .fillColor("#48070e")
          .text(signatory.role, blockX, footerTop + 27, {
            width: footerWidth,
            align: "center",
            characterSpacing: 0.56,
          });
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });

const processCertificateJob = async (job) => {
  if (job.name !== "generate-certificate") return;

  const { certificateId, eventId, registrationId, userId, customName } =
    job.data;

  try {
    const [event, registration, user, certRecord, bgBuffer] = await Promise.all(
      [
        eventRepo.findEventById(eventId),
        eventRegRepo.findRegistrationById(registrationId),
        userRepo.findById(userId),
        certRepo.findCertificateById(certificateId),
        getBackgroundBuffer(),
      ],
    );

    if (!event || !registration || !user) {
      throw new AppError(
        `Missing event, registration, or user for certificate ${certificateId}`,
        404,
      );
    }

    if (!registration.hasAttended) {
      throw new AppError(
        `Participant registration ${registrationId} does not have hasAttended=true`,
        403,
      );
    }

    let displayName;
    if (certRecord?.isCustomName && certRecord?.participantName) {
      displayName = certRecord.participantName;
    } else if (customName && String(customName).trim()) {
      displayName = String(customName).trim().replace(/\s+/g, " ");
    } else {
      displayName = await resolveParticipantDisplayName(user);
    }

    const pdfBuffer = await generateCertificatePdf({
      name: displayName,
      category: formatCategory(registration.section, registration.bracket),
      bgBuffer,
    });

    const s3Key = `certificates/${event._id}/cert_${registration._id}_${user._id}.pdf`;
    await uploadCertificatePdf(s3Key, pdfBuffer);
    await certRepo.markCertificateGenerated(certificateId, s3Key, displayName);

    workerLogger.log(
      `[CertificateWorker] Uploaded certificate ${certificateId} to R2 (${s3Key})`,
    );

    return { certificateId, s3Key };
  } catch (err) {
    await certRepo
      .markCertificateFailed(certificateId, err.message)
      .catch(() => null);
    throw err;
  }
};

export const initCertificateWorker = () => {
  const certificateWorker = new Worker(
    "certificateQueue",
    processCertificateJob,
    {
      connection: createRedisConnection(),
      concurrency: 2,
    },
  );

  certificateWorker.on("completed", (job) => {
    workerLogger.log(`[CertificateWorker] Job ${job.id} completed.`);
  });

  certificateWorker.on("failed", (job, err) => {
    workerLogger.error(
      `[CertificateWorker] Job ${job?.id} failed:`,
      err?.message || err,
    );
  });

  certificateWorker.on("error", (err) => {
    workerLogger.error("[CertificateWorker] Worker Redis error:", err.message);
  });

  workerLogger.log("Certificate worker initialized");
  return certificateWorker;
};
