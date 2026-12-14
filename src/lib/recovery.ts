import { useSyncExternalStore } from "react";

// Kept on device because the server stores only a hash and cannot show the code again.
const EVENT = "birit:recovery";
const key = (roomId: string) => `birit:recovery:${roomId}`;
const SEEN = (roomId: string) => `birit:recovery-seen:${roomId}`;

export function saveRecoveryCode(roomId: string, code: string): void {
  try {
    localStorage.setItem(key(roomId), code);
    localStorage.removeItem(SEEN(roomId));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    // Storage blocked: the one-time card is the only place the code is shown.
  }
}

function read(name: string): string | null {
  try {
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}

export function dismissRecoveryCard(roomId: string): void {
  try {
    localStorage.setItem(SEEN(roomId), "1");
    window.dispatchEvent(new Event(EVENT));
  } catch {
    // nothing to remember
  }
}

const subscribe = (onChange: () => void) => {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
};

/** The code this device holds for the room, or null (not stored, or storage blocked). Null on the server. */
export function useStoredRecoveryCode(roomId: string): string | null {
  return useSyncExternalStore(subscribe, () => read(key(roomId)), () => null);
}

/** True once the one-time card has been closed (or when there is no code to show). */
export function useRecoveryCardDismissed(roomId: string): boolean {
  return useSyncExternalStore(subscribe, () => read(SEEN(roomId)) !== null || read(key(roomId)) === null, () => true);
}
