import { z } from "zod";
import { CATEGORIES } from "@/lib/categories";
import { isVideoId } from "@/lib/youtube";

const text = z.string().trim().min(1);

const versionSchema = z.object({
  videoId: z.string().refine(isVideoId, "not a YouTube video id"),
  label: text,
  channel: z.string().nullable().optional(),
  isDefault: z.boolean(),
});

const songSchema = z
  .object({
    title: text,
    artist: text,
    aliases: z.array(text),
    categories: z.array(z.enum(CATEGORIES)),
    popularRank: z.number().int().positive().optional(),
    versions: z.array(versionSchema).min(1),
  })
  .refine((song) => song.categories.includes("Popular") === (song.popularRank !== undefined), "popularRank is set exactly when categories has Popular")
  .refine((song) => song.versions.filter((v) => v.isDefault).length === 1, "exactly one default version per song");

export const seedSchema = z.array(songSchema).superRefine((songs, ctx) => {
  const seen = new Set<string>();
  for (const song of songs) {
    for (const { videoId } of song.versions) {
      if (seen.has(videoId)) ctx.addIssue({ code: "custom", message: `video ${videoId} appears twice` });
      seen.add(videoId);
    }
  }
});

export type Seed = z.infer<typeof seedSchema>;
