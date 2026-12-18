import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
} from "@aws-sdk/client-s3";

import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

let cachedS3Client = null;

export const getR2Client = () => {
  if (!cachedS3Client) {
    cachedS3Client = new S3Client({
      region: "auto",
      endpoint: `https://${process.env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
      },
    });
  }
  return cachedS3Client;
};

export const uploadCertificatePdf = async (s3Key, pdfBuffer) => {
  const s3 = getR2Client();

  await s3.send(
    new PutObjectCommand({
      Bucket: process.env.R2_BUCKET_NAME,
      Key: s3Key,
      Body: pdfBuffer,
      ContentType: "application/pdf",
    }),
  );
  return s3Key;
};

export const getSignedCertificateUrl = async (
  s3Key,
  fileName = "certificate.pdf",
  expiresIn = 3600,
) => {
  const s3 = getR2Client();
  const safeFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_");
  const command = new GetObjectCommand({
    Bucket: process.env.R2_BUCKET_NAME,
    Key: s3Key,
    ResponseContentType: "application/pdf",
    ResponseContentDisposition: `attachment; filename="${safeFileName}"`,
  });
  return getSignedUrl(s3, command, { expiresIn });
};
