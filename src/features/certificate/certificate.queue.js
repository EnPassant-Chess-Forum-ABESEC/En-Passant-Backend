import { Queue } from "bullmq";
import { createRedisConnection } from "../../redis/redis.client.js";
import { workerLogger } from "../../utils/logger.js";

export const certificateQueue = new Queue("certificateQueue", {
  connection: createRedisConnection(),
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: "exponential",
      delay: 5000,
    },
    removeOnComplete: true,
    removeOnFail: 200,
  },
});

export const enqueueSingleCertificate = async (payload) => {
  const job = await certificateQueue.add("generate-certificate", payload, {
    jobId: `cert-${payload.registrationId}-${payload.userId}-${Date.now()}`,
  });

  workerLogger.log(
    `[CertificateQueue] Enqueued certificate job ${job.id} for registration ${payload.registrationId}`,
  );

  return job;
};

export const enqueueBulkCertificates = async (payloads) => {
  if (!payloads.length) return [];

  const timestamp = Date.now();
  const jobs = payloads.map((payload) => ({
    name: "generate-certificate",
    data: payload,
    opts: {
      jobId: `cert-${payload.registrationId}-${payload.userId}-${timestamp}`,
    },
  }));

  const queued = await certificateQueue.addBulk(jobs);

  workerLogger.log(
    `[CertificateQueue] Bulk-enqueued ${queued.length} certificate jobs`,
  );

  return queued;
};
