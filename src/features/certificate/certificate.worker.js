import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import ejs from "ejs";
import puppeteer from "puppeteer";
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

let globalBrowser = null;
let cachedTemplateAssets = null;
let clerkClient = null;

const getClerkClient = () => {
  if (!clerkClient && process.env.CLERK_SECRET_KEY) {
    clerkClient = createClerkClient({
      secretKey: process.env.CLERK_SECRET_KEY,
    });
  }
  return clerkClient;
};

const resolveParticipantDisplayName = async (user) => {
  const dbName = String(user?.userName || "")
    .trim()
    .replace(/\s+/g, " ");

  if (dbName && dbName !== "Unnamed User" && /\s/.test(dbName)) {
    return dbName;
  }

  // Fallback to Clerk firstName + lastName when MongoDB userName has no space (e.g. Clerk username fallback)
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
      // Fall back cleanly to formatting dbName
    }
  }

  return formatParticipantName(dbName) || "Participant";
};

const getBrowser = async () => {
  if (!globalBrowser) {
    const launchOptions = {
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    };

    if (process.env.PUPPETEER_EXECUTABLE_PATH) {
      launchOptions.executablePath = process.env.PUPPETEER_EXECUTABLE_PATH;
    }

    globalBrowser = await puppeteer.launch(launchOptions);
    globalBrowser.on("disconnected", () => {
      globalBrowser = null;
    });
  }

  return globalBrowser;
};

const getTemplateAssets = async () => {
  if (!cachedTemplateAssets) {
    const [cssContent, bgBuffer] = await Promise.all([
      fs.readFile(path.join(TEMPLATE_DIR, "certificate.css"), "utf-8"),
      fs.readFile(path.join(TEMPLATE_DIR, "certificate_background.png")),
    ]);

    cachedTemplateAssets = {
      cssContent,
      bgDataUri: `data:image/png;base64,${bgBuffer.toString("base64")}`,
    };
  }
  return cachedTemplateAssets;
};

const formatCategory = (section, bracket) => {
  const secRaw = String(section || "open")
    .trim()
    .toLowerCase();
  const brkRaw = String(bracket || "open")
    .trim()
    .toLowerCase();

  const secLabel =
    secRaw === "womens" || secRaw === "women"
      ? "Women's"
      : secRaw === "interclub" || secRaw === "inter-club"
        ? "Inter-Club"
        : secRaw.toUpperCase();

  if (
    !brkRaw ||
    brkRaw === secRaw ||
    (secRaw === "womens" && brkRaw === "open")
  ) {
    return secLabel.toUpperCase();
  }

  return `${secLabel} (${brkRaw})`.toUpperCase();
};

const renderCertificateHtml = async ({ name, category }) => {
  const templatePath = path.join(TEMPLATE_DIR, "certificate.ejs");
  const [{ cssContent, bgDataUri }, rawHtml] = await Promise.all([
    getTemplateAssets(),
    ejs.renderFile(templatePath, { name, category }),
  ]);

  return rawHtml
    .replace(
      /<link\s+rel=["']stylesheet["']\s+href=["']certificate\.css["']\s*\/?>/i,
      () => `<style>${cssContent}</style>`,
    )
    .replace(
      /src=["']certificate_background\.png["']/i,
      () => `src="${bgDataUri}"`,
    );
};

const processCertificateJob = async (job) => {
  if (job.name !== "generate-certificate") return;

  const { certificateId, eventId, registrationId, userId, customName } =
    job.data;

  try {
    const [event, registration, user, certRecord] = await Promise.all([
      eventRepo.findEventById(eventId),
      eventRegRepo.findRegistrationById(registrationId),
      userRepo.findById(userId),
      certRepo.findCertificateById(certificateId),
    ]);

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
    if (customName && String(customName).trim()) {
      displayName = String(customName).trim().replace(/\s+/g, " ");
    } else if (certRecord?.isCustomName && certRecord?.participantName) {
      displayName = certRecord.participantName;
    } else {
      displayName = await resolveParticipantDisplayName(user);
    }

    const html = await renderCertificateHtml({
      name: displayName,
      category: formatCategory(registration.section, registration.bracket),
    });

    const browser = await getBrowser();
    const page = await browser.newPage();

    let pdfBuffer;
    try {
      await page.setViewport({ width: 1450, height: 1024 });
      await page.setContent(html, { waitUntil: "networkidle2", timeout: 60000 });
      await page.evaluateHandle("document.fonts.ready");

      pdfBuffer = await page.pdf({
        printBackground: true,
        preferCSSPageSize: true,
        margin: { top: "0", right: "0", bottom: "0", left: "0" },
      });
    } finally {
      await page.close();
    }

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
