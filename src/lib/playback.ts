export const PLAYBACK_STATES = ["IDLE", "CALLED", "LOADING", "PLAYING", "PAUSED", "BREAK"] as const;
export type PlaybackState = (typeof PLAYBACK_STATES)[number];
export const STAGE_STATES = ["ok", "needs_tap", "config_error", "player_error"] as const;
export type StageState = (typeof STAGE_STATES)[number];
export const COMMAND_KINDS = ["skip", "restart", "pause", "resume"] as const;
export type CommandKind = (typeof COMMAND_KINDS)[number];

/** `none`: no stage was ever paired; `paired`: a screen has the cookie but hasn't tapped Start; `disconnected`: it was running and went quiet. */
export type StageLink = "none" | "paired" | "connected" | "disconnected";

/** What every screen may know about playback. Times are epoch milliseconds (compare with `serverNow`, not the phone's clock). */
export interface PlaybackSnapshot {
  state: PlaybackState;
  reservationId: string | null;
  runNo: number;
  positionS: number;
  positionAt: number;
  durationS: number | null;
  commandId: string | null;
  commandAt: number | null;
  ackedCommandId: string | null;
  breakPending: boolean;
  stage: StageLink;
}

/** Stage-reported failure codes: YouTube's player error numbers, or "timeout" when nothing played within 20 s of loading. */
export type FailureCode = number | "timeout";

export const PAIRING_MINUTES = 10;
/** Codes YouTube won't recover from: the song waits for a new video without a reload. 153 is the stage's own setup. */
export const PERMANENT_CODES: ReadonlySet<FailureCode> = new Set<FailureCode>([2, 100, 101, 150]);
export const failsAtOnce = (code: FailureCode) => code === 153 || PERMANENT_CODES.has(code);

/** Plain sentence for the singer. 153 (a stage configuration problem) is the host's business, so the singer just hears it wouldn't load. */
export function singerReason(code: FailureCode): string {
  if (code === 100) return "The video was removed or is private.";
  if (code === 101 || code === 150) return "The video's owner turned off embedding.";
  if (code === 2) return "The link isn't a valid video.";
  return "The video wouldn't load.";
}

export const hostReason = (code: FailureCode): string => (code === 153 ? "Stage configuration problem" : singerReason(code));
