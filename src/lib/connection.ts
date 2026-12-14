/** What the connection pill should say, from the raw signals (pure, for tests). */
export type ConnectionState = "offline" | "reconnecting" | "ok";

/**
 * Offline when the phone says so. "Reconnecting" only once the live connection has been down for a while
 * (`streamDownLong`): a blip while switching networks shouldn't flash a warning.
 */
export function connectionState(online: boolean, streamDownLong: boolean): ConnectionState {
  if (!online) return "offline";
  return streamDownLong ? "reconnecting" : "ok";
}

export function connectionMessage(state: ConnectionState | "back"): string {
  switch (state) {
    case "offline":
      return "You’re offline. Changes need a connection.";
    case "reconnecting":
      return "Reconnecting… live updates are paused.";
    case "back":
      return "Back online";
    case "ok":
      return "";
  }
}
