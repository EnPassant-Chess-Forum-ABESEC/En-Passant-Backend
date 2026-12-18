import { z } from "zod";

const objectId = (label) =>
  z.string().regex(/^[0-9a-fA-F]{24}$/, `Invalid ${label} format`);

export const generateCertificatesSchema = z.object({
  body: z.object({
    eventId: objectId("Event ID"),
    forceRegenerate: z.boolean().optional().default(false),
  }),
});

export const certificateIdParamSchema = z.object({
  params: z.object({
    id: objectId("Certificate or Registration ID"),
  }),
});

export const eventIdParamSchema = z.object({
  params: z.object({
    eventId: objectId("Event ID"),
  }),
});

export const requestMyCertificateSchema = z.object({
  body: z.object({
    registrationId: objectId("Registration ID"),
    name: z
      .string()
      .trim()
      .min(2, "Name must be at least 2 characters")
      .max(80, "Name must be at most 80 characters")
      .transform((val) =>
        val
          .replace(/[\r\n\t]+/g, " ")
          .replace(/\s+/g, " ")
          .trim(),
      ),
  }),
});
