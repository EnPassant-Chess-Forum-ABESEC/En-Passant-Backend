import { AppError } from "../../utils/AppError.js";
import * as eventRepo from "../events/event.repository.js";
import * as userRepo from "../users/user.repository.js";
import * as eventRegRepo from "../events/registration/event.registration.repository.js";
import * as certRepo from "./certificate.repository.js";
import {
  enqueueBulkCertificates,
  enqueueSingleCertificate,
} from "./certificate.queue.js";
import { getSignedCertificateUrl } from "./certificate.r2.js";

export const formatParticipantName = (rawName) => {
  const trimmed = String(rawName || "")
    .trim()
    .replace(/\s+/g, " ");
  if (!trimmed) return "";
  if (/\s/.test(trimmed)) return trimmed;

  return trimmed
    .replace(/[-_]+/g, " ")
    .replace(/([a-z])\.([a-z])/gi, "$1 $2")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();
};

const isRegistrationOwner = (reg, userId) => {
  const uid = userId.toString();
  const extractRefId = (ref) => ref?._id?.toString() || ref?.toString();
  return (
    extractRefId(reg.registeredBy) === uid ||
    extractRefId(reg.team?.leaderId) === uid ||
    (Array.isArray(reg.team?.members) &&
      reg.team.members.some((m) => extractRefId(m?.userId) === uid))
  );
};

const serializeCertificate = (cert, reg, event) => {
  const certObj = cert?.toObject ? cert.toObject() : { ...cert };
  const resolvedEvent =
    event && event._id
      ? {
          _id: event._id,
          title: event.title,
          startDate: event.startDate,
          endDate: event.endDate,
        }
      : certObj.eventId;

  return {
    ...certObj,
    registrationId:
      reg?._id || certObj.registrationId?._id || certObj.registrationId,
    userId: certObj.userId?._id || certObj.userId,
    eventId: resolvedEvent,
  };
};

const extractUsersFromRegistration = (reg) => {
  const usersMap = new Map();

  const addUser = (u) => {
    if (u && u._id) {
      usersMap.set(u._id.toString(), u);
    }
  };

  addUser(reg.registeredBy);
  addUser(reg.team?.leaderId);
  if (Array.isArray(reg.team?.members)) {
    for (const member of reg.team.members) {
      addUser(member?.userId);
    }
  }

  return Array.from(usersMap.values());
};

export const queueCertificatesForEvent = async (
  eventId,
  forceRegenerate = false,
) => {
  const event = await eventRepo.findEventById(eventId);
  if (!event) {
    throw new AppError("Event not found", 404);
  }

  const attendedRegistrations = await eventRegRepo.findAllRegistrationsByEventId(
    eventId,
    { hasAttended: true },
  );

  if (attendedRegistrations.length === 0) {
    return {
      attendedRegistrations: 0,
      enqueued: 0,
      skippedExisting: 0,
    };
  }

  const existingGeneratedSet = forceRegenerate
    ? new Set()
    : await certRepo.findGeneratedMapByEvent(eventId);

  const payloads = [];
  let skippedExisting = 0;

  for (const reg of attendedRegistrations) {
    const participants = extractUsersFromRegistration(reg);

    for (const user of participants) {
      const pairKey = `${reg._id.toString()}:${user._id.toString()}`;
      if (existingGeneratedSet.has(pairKey)) {
        skippedExisting++;
        continue;
      }

      const certDoc = await certRepo.upsertCertificate(
        event._id,
        reg._id,
        user._id,
        user.userName || "Participant",
        reg.section || "open",
        reg.bracket || "open",
        { preserveCustomName: true },
      );

      payloads.push({
        certificateId: certDoc._id.toString(),
        eventId: event._id.toString(),
        registrationId: reg._id.toString(),
        userId: user._id.toString(),
        customName: certDoc.isCustomName ? certDoc.participantName : undefined,
      });
    }
  }

  await enqueueBulkCertificates(payloads);

  return {
    attendedRegistrations: attendedRegistrations.length,
    enqueued: payloads.length,
    skippedExisting,
  };
};

export const queueCertificateForRegistration = async (regId) => {
  const reg = await eventRegRepo.findRegistrationById(regId);
  if (!reg || !reg.hasAttended) return 0;

  const populatedRegs = await eventRegRepo.findAllRegistrationsByEventId(
    reg.eventId,
    { _id: reg._id, hasAttended: true },
  );
  if (!populatedRegs.length) return 0;

  const participants = extractUsersFromRegistration(populatedRegs[0]);
  for (const user of participants) {
    const certDoc = await certRepo.upsertCertificate(
      reg.eventId,
      reg._id,
      user._id,
      user.userName || "Participant",
      reg.section || "open",
      reg.bracket || "open",
      { preserveCustomName: true },
    );

    await enqueueSingleCertificate({
      certificateId: certDoc._id.toString(),
      eventId: reg.eventId.toString(),
      registrationId: reg._id.toString(),
      userId: user._id.toString(),
      customName: certDoc.isCustomName ? certDoc.participantName : undefined,
    });
  }

  return participants.length;
};

export const getMyCertificates = async (userId, eventId = null) => {
  const [myRegistrations, existingCerts, user] = await Promise.all([
    eventRegRepo.getAllMyRegistrations(userId),
    certRepo.findByUser(userId, eventId),
    userRepo.findById(userId),
  ]);

  const defaultName = formatParticipantName(user?.userName);
  const certByRegId = new Map(
    existingCerts.map((c) => [
      (c.registrationId?._id || c.registrationId)?.toString(),
      c,
    ]),
  );

  const attendedRegs = myRegistrations.filter((reg) => {
    if (!reg.hasAttended) return false;
    if (!eventId) return true;
    const regEventId = (reg.eventId?._id || reg.eventId)?.toString();
    return regEventId === eventId.toString();
  });

  return attendedRegs.map((reg) => {
    const cert = certByRegId.get(reg._id.toString());
    return {
      _id: cert?._id || null,
      registrationId: reg._id,
      eventId: reg.eventId,
      section: cert?.section || reg.section || "open",
      bracket: cert?.bracket || reg.bracket || "open",
      participantName: cert?.participantName || defaultName,
      isCustomName: Boolean(cert?.isCustomName),
      status: cert?.status || "unrequested",
      s3Key: cert?.s3Key || null,
      generatedAt: cert?.generatedAt || null,
      lastError: cert?.lastError || null,
      hasAttended: true,
    };
  });
};

export const requestMyCertificate = async (user, { registrationId, name }) => {
  const reg = await eventRegRepo.findRegistrationById(registrationId);
  if (!reg) {
    throw new AppError("Registration not found", 404);
  }

  if (!isRegistrationOwner(reg, user._id) && user.role !== "admin") {
    throw new AppError("Unauthorized to access this registration", 403);
  }

  if (!reg.hasAttended) {
    throw new AppError(
      "Certificate is only available for participants who attended the event",
      403,
    );
  }

  const event = await eventRepo.findEventById(reg.eventId);
  if (!event) {
    throw new AppError("Event not found", 404);
  }

  const cleanName = String(name || "")
    .trim()
    .replace(/\s+/g, " ");
  if (cleanName.length < 2) {
    throw new AppError("Please enter a valid name for the certificate", 400);
  }

  const existingCert = await certRepo.findCertificateByRegistrationAndUser(
    reg._id,
    user._id,
  );

  // If already generated with the exact requested name, serve directly from R2
  if (
    existingCert &&
    existingCert.status === "generated" &&
    existingCert.s3Key &&
    existingCert.participantName === cleanName
  ) {
    const rawFileName = `${cleanName}_${event.title || "Event"}_Certificate.pdf`;
    const url = await getSignedCertificateUrl(
      existingCert.s3Key,
      rawFileName,
      3600,
    );
    return {
      status: "generated",
      certificate: serializeCertificate(existingCert, reg, event),
      url,
      fileName: rawFileName.replace(/[^a-zA-Z0-9._-]/g, "_"),
    };
  }

  const certDoc = await certRepo.upsertCertificate(
    event._id,
    reg._id,
    user._id,
    cleanName,
    reg.section || "open",
    reg.bracket || "open",
    { isCustomName: true },
  );

  await enqueueSingleCertificate({
    certificateId: certDoc._id.toString(),
    eventId: event._id.toString(),
    registrationId: reg._id.toString(),
    userId: user._id.toString(),
    customName: cleanName,
  });

  return {
    status: "pending",
    certificate: serializeCertificate(certDoc, reg, event),
  };
};

export const getEventCertificatesStatus = async (eventId) => {
  return certRepo.findCertificatesByEvent(eventId);
};

export const getCertificateDownload = async (id, requestingUser) => {
  let cert = await certRepo.findCertificateById(id);
  if (!cert) {
    cert = await certRepo.findCertificateByRegistrationAndUser(
      id,
      requestingUser._id,
    );
  }

  if (!cert) {
    throw new AppError("Certificate not found", 404);
  }

  const certUserId = cert.userId?._id?.toString() || cert.userId?.toString();
  if (
    certUserId !== requestingUser._id.toString() &&
    requestingUser.role !== "admin"
  ) {
    throw new AppError("Unauthorized to access this certificate", 403);
  }

  if (!cert.registrationId?.hasAttended) {
    throw new AppError(
      "Certificate is only available for participants who attended the event",
      403,
    );
  }

  if (cert.status !== "generated" || !cert.s3Key) {
    throw new AppError("Certificate PDF has not been generated yet", 404);
  }

  const fileName = `${cert.participantName}_${cert.eventId?.title || "Event"}_Certificate.pdf`;
  const url = await getSignedCertificateUrl(cert.s3Key, fileName, 3600);

  return {
    url,
    fileName: fileName.replace(/[^a-zA-Z0-9._-]/g, "_"),
  };
};
