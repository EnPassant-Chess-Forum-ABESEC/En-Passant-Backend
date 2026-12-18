import express from "express";
import { userAuth, adminAuth } from "../../middleware/auth.middleware.js";
import { validate } from "../../middleware/validate.middleware.js";
import {
  generateCertificatesSchema,
  certificateIdParamSchema,
  eventIdParamSchema,
  requestMyCertificateSchema,
} from "./certificate.validation.js";
import {
  generateEventCertificates,
  getEventCertificatesStatus,
  getMyCertificates,
  requestMyCertificate,
  downloadCertificate,
} from "./certificate.controller.js";

const router = express.Router();

router.get("/my", userAuth, getMyCertificates);
router.post(
  "/request",
  userAuth,
  validate(requestMyCertificateSchema),
  requestMyCertificate,
);
router.get(
  "/:id/download",
  userAuth,
  validate(certificateIdParamSchema),
  downloadCertificate,
);

router.post(
  "/generate",
  adminAuth,
  validate(generateCertificatesSchema),
  generateEventCertificates,
);
router.get(
  "/event/:eventId",
  adminAuth,
  validate(eventIdParamSchema),
  getEventCertificatesStatus,
);

export default router;
