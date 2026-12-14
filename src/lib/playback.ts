export const PLAYBACK_STATES = ["IDLE", "CALLED", "LOADING", "PLAYING", "PAUSED", "BREAK"] as const;
export type PlaybackState = (typeof PLAYBACK_STATES)[number];
export const STAGE_STATES = ["ok", "needs_tap", "config_error", "player_error"] as const;
export type StageState = (typeof STAGE_STATES)[number];
export const COMMAND_KINDS = ["skip", "restart", "pause", "resume", "seek"] as const;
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
  /** The stage's player has been stalled for 1.5 s or more. */
  buffering: boolean;
  /** Host and stage only; guests never see these. */
  commandKind?: CommandKind | null;
  volume?: number;
  muted?: boolean;
}

/** Stage-reported failure codes: YouTube's player error numbers, or "timeout" when nothing played within 20 s of loading. */
export type FailureCode = number | "timeout";

export const PAIRING_MINUTES = 10;
/** One rule, two sides: the server holds a second restart/seek this long while the first is unacked, and the host UI calls the stage unresponsive after it. */
export const ACK_WAIT_MS = 3000;
/** Codes YouTube won't recover from: the song waits for a new video without a reload. 153 is the stage's own setup. */
export const PERMANENT_CODES: ReadonlySet<FailureCode> = new Set<FailureCode>([2, 100, 101, 150]);
export const failsAtOnce = (code: FailureCode) => code === 153 || PERMANENT_CODES.has(code);

export const AVAILABILITIES = ["UNAVAILABLE", "RESTRICTED", "TEMPORARY_ERROR", "CONFIG"] as const;
export type Availability = (typeof AVAILABILITIES)[number];
/** Why a video failed, for the failure record: gone (2, 100), owner/region restricted (101, 150), a passing problem (5, timeout, unknown), or our own setup (153). */
export function availabilityOf(code: FailureCode): Availability {
  if (code === 2 || code === 100) return "UNAVAILABLE";
  if (code === 101 || code === 150) return "RESTRICTED";
  return code === 153 ? "CONFIG" : "TEMPORARY_ERROR";
}

/** Plain sentence for the singer. 153 (a stage configuration problem) is the host's business, so the singer just hears it wouldn't load. */
export function singerReason(code: FailureCode): string {
  if (code === 100) return "The video was removed or is private.";
  if (code === 101 || code === 150) return "The video's owner turned off embedding.";
  if (code === 2) return "The link isn't a valid video.";
  return "The video wouldn't load.";
}

export const hostReason = (code: FailureCode): string => (code === 153 ? "Stage configuration problem" : singerReason(code));

const RESUME_BACK_S = 3;
const END_MARGIN_S = 5;

/**
 * Where a reloaded stage restarts a song: the last saved position, advanced by the time since it was saved while
 * playing, kept clear of the end (a long-gone stage must not seek past it), then backed off a few seconds.
 */
export function resumeSeconds(pb: Pick<PlaybackSnapshot, "state" | "positionS" | "positionAt" | "durationS">, serverNow: number): number {
  const advanced = pb.state === "PLAYING" ? pb.positionS + Math.max(0, serverNow - pb.positionAt) / 1000 : pb.positionS;
  const capped = Math.min(advanced, pb.durationS ? Math.max(0, pb.durationS - END_MARGIN_S) : pb.positionS);
  return Math.max(0, capped - RESUME_BACK_S);
}
