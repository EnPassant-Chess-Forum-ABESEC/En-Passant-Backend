import * as certService from "./certificate.service.js";
import { logAdminAction } from "../logs/audit.service.js";

export const generateEventCertificates = async (req, res, next) => {
  try {
    const { eventId, forceRegenerate } = req.body;
    const summary = await certService.queueCertificatesForEvent(
      eventId,
      forceRegenerate,
    );

    await logAdminAction(
      req.user,
      "GENERATE_EVENT_CERTIFICATES",
      eventId,
      summary,
    );

    return res.status(202).json({
      success: true,
      message: "Certificates queued for attended participants",
      ...summary,
    });
  } catch (error) {
    next(error);
  }
};

export const getEventCertificatesStatus = async (req, res, next) => {
  try {
    const certificates = await certService.getEventCertificatesStatus(
      req.params.eventId,
    );

    return res.status(200).json({
      success: true,
      total: certificates.length,
      certificates,
    });
  } catch (error) {
    next(error);
  }
};

export const getMyCertificates = async (req, res, next) => {
  try {
    const certificates = await certService.getMyCertificates(
      req.user._id,
      req.query.eventId || null,
    );

    return res.status(200).json({
      success: true,
      certificates,
    });
  } catch (error) {
    next(error);
  }
};

export const requestMyCertificate = async (req, res, next) => {
  try {
    const result = await certService.requestMyCertificate(req.user, req.body);

    return res.status(result.status === "generated" ? 200 : 202).json({
      success: true,
      ...result,
    });
  } catch (error) {
    next(error);
  }
};

export const downloadCertificate = async (req, res, next) => {
  try {
    const { url, fileName } = await certService.getCertificateDownload(
      req.params.id,
      req.user,
    );

    if (req.query.redirect === "true") {
      return res.redirect(url);
    }

    return res.status(200).json({
      success: true,
      url,
      fileName,
    });
  } catch (error) {
    next(error);
  }
};
