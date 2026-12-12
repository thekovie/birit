/** An error the API may show to the user: a stable code, an HTTP status and a plain sentence. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** Extra data the screen needs to explain the error (e.g. the song that is already queued). */
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const notFound = () => new AppError(404, "NOT_FOUND", "This party doesn’t exist or has ended.");
export const forbidden = (message = "Only the host can do that.") => new AppError(403, "FORBIDDEN", message);
export const closed = () => new AppError(409, "ROOM_CLOSED", "This party has ended.");
export const locked = () => new AppError(403, "ROOM_LOCKED", "The host has locked this party. Ask them to open it.");
