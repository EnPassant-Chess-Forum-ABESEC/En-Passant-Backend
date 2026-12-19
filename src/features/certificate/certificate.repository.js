import Certificate from "./certificate.model.js";

export const upsertCertificate = async (
  eventId,
  registrationId,
  userId,
  participantName,
  section,
  bracket,
  options = {},
) => {
  const {
    isCustomName = false,
    preserveCustomName = false,
    incrementNameChange = false,
  } = options;

  let resolvedName = participantName;
  if (preserveCustomName) {
    const existing = await Certificate.findOne({ registrationId, userId })
      .select("isCustomName participantName")
      .lean();
    if (existing?.isCustomName && existing?.participantName) {
      resolvedName = existing.participantName;
    }
  }

  const setFields = {
    eventId,
    participantName: resolvedName,
    section: section || "open",
    bracket: bracket || "open",
    status: "pending",
    lastError: null,
  };

  if (isCustomName) {
    setFields.isCustomName = true;
  }

  const updateOp = { $set: setFields };
  if (incrementNameChange) {
    updateOp.$inc = { nameChangeCount: 1 };
  }

  return Certificate.findOneAndUpdate(
    { registrationId, userId },
    updateOp,
    { upsert: true, returnDocument: "after" },
  );
};

export const createInitialCertificate = async ({
  eventId,
  registrationId,
  userId,
  participantName,
  isCustomName = false,
  nameChangeCount = 0,
  section,
  bracket,
}) =>
  Certificate.create({
    eventId,
    registrationId,
    userId,
    participantName,
    isCustomName,
    nameChangeCount,
    section: section || "open",
    bracket: bracket || "open",
    status: "pending",
    lastError: null,
  });

export const claimCertificateNameChange = async (certId, participantName) =>
  Certificate.findOneAndUpdate(
    {
      _id: certId,
      isCustomName: { $ne: true },
      $and: [
        {
          $or: [
            { nameChangeCount: { $lt: 1 } },
            { nameChangeCount: { $exists: false } },
          ],
        },
        {
          $or: [
            { generationCount: { $lt: 2 } },
            { generationCount: { $exists: false } },
          ],
        },
      ],
    },
    {
      $set: {
        participantName,
        isCustomName: true,
        status: "pending",
        lastError: null,
      },
      $inc: { nameChangeCount: 1 },
    },
    { returnDocument: "after" },
  );

export const retryFailedCertificate = async (certId) =>
  Certificate.findOneAndUpdate(
    {
      _id: certId,
      status: "failed",
      $or: [
        { generationCount: { $lt: 2 } },
        { generationCount: { $exists: false } },
      ],
    },
    {
      $set: {
        status: "pending",
        lastError: null,
      },
    },
    { returnDocument: "after" },
  );

export const markCertificateGenerated = async (
  certId,
  s3Key,
  participantName = null,
) => {
  const updateFields = {
    s3Key,
    status: "generated",
    generatedAt: new Date(),
    lastError: null,
  };
  if (participantName) {
    updateFields.participantName = participantName;
  }

  return Certificate.findByIdAndUpdate(
    certId,
    {
      $set: updateFields,
      $inc: { generationCount: 1 },
    },
    {
      returnDocument: "after",
    },
  );
};

export const markCertificateFailed = async (certId, lastError = null) => {
  return Certificate.findByIdAndUpdate(
    certId,
    {
      $set: {
        status: "failed",
        lastError,
      },
    },
    {
      returnDocument: "after",
    },
  );
};

export const findCertificateById = async (certId) => {
  return Certificate.findById(certId)
    .populate("eventId", "title startDate endDate")
    .populate("registrationId", "hasAttended section bracket registeredBy team")
    .populate("userId", "userName email");
};

export const findCertificateByRegistrationAndUser = async (
  registrationId,
  userId,
) => {
  return Certificate.findOne({ registrationId, userId })
    .populate("eventId", "title startDate endDate")
    .populate("registrationId", "hasAttended section bracket registeredBy team")
    .populate("userId", "userName email");
};

export const findGeneratedMapByEvent = async (eventId) => {
  const generated = await Certificate.find({
    eventId,
    status: "generated",
    s3Key: { $ne: null },
  })
    .select("registrationId userId")
    .lean();

  return new Set(
    generated.map((c) => `${c.registrationId.toString()}:${c.userId.toString()}`),
  );
};

export const findByUser = async (userId, eventId = null) => {
  const query = { userId };
  if (eventId) query.eventId = eventId;

  return Certificate.find(query)
    .populate("eventId", "title startDate endDate")
    .populate("registrationId", "hasAttended section bracket")
    .sort({ updatedAt: -1 })
    .lean();
};

export const findGeneratedByUser = async (userId, eventId = null) => {
  const query = { userId, status: "generated", s3Key: { $ne: null } };
  if (eventId) query.eventId = eventId;

  const certs = await Certificate.find(query)
    .populate("eventId", "title startDate endDate")
    .populate("registrationId", "hasAttended section bracket")
    .sort({ generatedAt: -1 })
    .lean();

  return certs.filter((c) => c.registrationId?.hasAttended === true);
};

export const findCertificatesByEvent = async (eventId) => {
  return Certificate.find({ eventId })
    .populate("userId", "userName email")
    .populate("registrationId", "hasAttended section bracket")
    .sort({ createdAt: -1 })
    .lean();
};
