import { z } from "zod";

/** Room settings with the defaults of brief section 6. Only some have a UI in this slice; all are stored. */
export const roomSettingsSchema = z.object({
  queueMode: z.enum(["fair", "fifo"]),
  maxPending: z.number().int().min(1).max(10),
  guestApproval: z.boolean(),
  autoAdvance: z.boolean(),
  guestPlayback: z.boolean(),
  countdownS: z.number().int().min(0).max(30),
  reservationsOpen: z.boolean(),
});
export type RoomSettings = z.infer<typeof roomSettingsSchema>;

export const DEFAULT_SETTINGS: RoomSettings = {
  queueMode: "fair",
  maxPending: 3,
  guestApproval: false,
  autoAdvance: true,
  guestPlayback: false,
  countdownS: 5,
  reservationsOpen: true,
};
