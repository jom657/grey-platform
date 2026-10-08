import { z } from "zod";

// Request bodies Muse may send. Muse can only report: a status change via
// complete, notes, and file links. Nothing else is writable.

const httpsUrl = z
  .string()
  .trim()
  .max(2000)
  .url()
  .refine((u) => u.startsWith("https://"), "File links must use https");

export const completeBodySchema = z
  .object({
    summary: z.string().trim().min(1).max(300),
    files: z.array(httpsUrl).max(10).optional().default([]),
    notes: z.string().trim().max(2000).optional().default(""),
  })
  .strict();

export const noteBodySchema = z.object({ text: z.string().trim().min(1).max(2000) }).strict();

export const stalledBodySchema = z.object({ reason: z.string().trim().min(1).max(1000) }).strict();

export const MAX_BODY_BYTES = 16 * 1024;

export type CompleteBody = z.infer<typeof completeBodySchema>;
export type NoteBody = z.infer<typeof noteBodySchema>;
export type StalledBody = z.infer<typeof stalledBodySchema>;
