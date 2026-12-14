import { z } from "zod";

/** Exactly one of `videoId` (a pasted link, already parsed) or `versionId` (a songbook pick). */
export const videoSourceSchema = z
  .object({ videoId: z.string().length(11).optional(), versionId: z.uuid().optional(), allowDuplicate: z.boolean().optional() })
  .refine((v) => Boolean(v.videoId) !== Boolean(v.versionId), { message: "Pick a video or a songbook version." });

// Postgres text rejects NUL; drop control characters here so a stray one never costs the reservation.
export const cleanText = (max: number) => z.string().transform((s) => s.replace(/\p{Cc}/gu, "").trim()).pipe(z.string().max(max));
const note = cleanText(100).optional();

export const reserveSchema = z.object({
  videoId: z.string().length(11).optional(),
  versionId: z.uuid().optional(),
  allowDuplicate: z.boolean().optional(),
  performerId: z.uuid().optional(),
  newPerformerName: z.string().max(100).optional(),
  contribute: z.object({ title: note, artist: note, version: note }).optional(),
}).refine((v) => Boolean(v.videoId) !== Boolean(v.versionId), { message: "Pick a video or a songbook version." });

export type VideoSource = z.infer<typeof videoSourceSchema>;
export type ReserveInput = z.infer<typeof reserveSchema>;
