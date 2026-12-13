import { log } from "@/lib/logger";
import { getDb } from "@/server/db/client";
import { EVENTS_CHANNEL } from "@/server/mutations";
import { singleton } from "@/server/singleton";

/** Caps so one room or one script cannot exhaust the single app instance. */
export const MAX_STREAMS = 500;
export const MAX_STREAMS_PER_PARTICIPANT = 4;
/**
 * A whole party shares one public address on its Wi-Fi (30 people, a few rooms), so this is generous; it still stops
 * one address from taking the whole instance. Phones turned away fall back to polling.
 */
export const MAX_STREAMS_PER_ADDRESS = 64;
/** Presence changes (a phone locking, a tab closing) are batched: one update after things settle. */
export const PRESENCE_DEBOUNCE_MS = 1000;

export interface Subscriber {
  /** A new revision was committed (NaN: re-read the log, e.g. after a reconnect). */
  onChange: (revision: number) => void;
  /** Who is connected now. Not durable and not a revision: a restart simply starts from whoever reconnects. */
  onPresence: (connected: string[]) => void;
  onClose?: () => void;
}

// NOTIFY is only a doorbell: streams read from the durable event log, so a missed notification costs latency,
// never data. Presence lives only in memory to avoid DB writes.
class Hub {
  private subscribers = new Map<string, Set<Subscriber>>();
  private perParticipant = new Map<string, number>();
  private perAddress = new Map<string, number>();
  private connected = new Map<string, Map<string, number>>();
  private presenceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private total = 0;
  private listening: Promise<void> | null = null;

  private ensureListening(): Promise<void> {
    this.listening ??= getDb()
      .$client.listen(
        EVENTS_CHANNEL,
        (payload) => {
          const [roomId, rev] = payload.split(":");
          const revision = Number(rev);
          for (const subscriber of this.subscribers.get(roomId) ?? []) subscriber.onChange(revision);
        },
        // postgres.js re-runs LISTEN after reconnecting; wake every stream so it re-reads the log.
        () => {
          for (const set of this.subscribers.values()) for (const subscriber of set) subscriber.onChange(Number.NaN);
        },
      )
      .then(() => undefined)
      .catch((error: unknown) => {
        this.listening = null;
        log.error("realtime listen failed", { error });
        throw error;
      });
    return this.listening;
  }

  /** Participant ids with at least one open stream in this room. */
  connectedIn(roomId: string): string[] {
    return [...(this.connected.get(roomId)?.keys() ?? [])];
  }

  private schedulePresence(roomId: string) {
    if (this.presenceTimers.has(roomId)) return;
    const timer = setTimeout(() => {
      this.presenceTimers.delete(roomId);
      const ids = this.connectedIn(roomId);
      for (const subscriber of this.subscribers.get(roomId) ?? []) subscriber.onPresence(ids);
    }, PRESENCE_DEBOUNCE_MS);
    timer.unref();
    this.presenceTimers.set(roomId, timer);
  }

  private count(map: Map<string, number>, key: string, by: 1 | -1) {
    const next = (map.get(key) ?? 0) + by;
    if (next <= 0) map.delete(key);
    else map.set(key, next);
  }

  /**
   * Returns an unsubscribe function, or null when a connection cap is reached. The stage screen is exempt from the
   * per-address cap (it shares the party's Wi-Fi address with the phones) and is never listed as present.
   */
  async subscribe(roomId: string, participantId: string, address: string, subscriber: Subscriber, isStage = false): Promise<(() => void) | null> {
    if (this.total >= MAX_STREAMS || (this.perParticipant.get(participantId) ?? 0) >= MAX_STREAMS_PER_PARTICIPANT || (!isStage && (this.perAddress.get(address) ?? 0) >= MAX_STREAMS_PER_ADDRESS)) return null;
    // Reserve the slot before waiting for LISTEN, so a burst at cold start cannot overshoot the caps.
    this.total += 1;
    this.count(this.perParticipant, participantId, 1);
    this.count(this.perAddress, address, 1);
    const set = this.subscribers.get(roomId) ?? new Set<Subscriber>();
    set.add(subscriber);
    this.subscribers.set(roomId, set);
    const inRoom = this.connected.get(roomId) ?? new Map<string, number>();
    if (!isStage) {
      this.count(inRoom, participantId, 1);
      this.connected.set(roomId, inRoom);
      this.schedulePresence(roomId);
    }
    let active = true;
    const release = () => {
      if (!active) return;
      active = false;
      this.total -= 1;
      this.count(this.perParticipant, participantId, -1);
      this.count(this.perAddress, address, -1);
      if (!isStage) {
        this.count(inRoom, participantId, -1);
        // A stage holds a throwaway map; only the room's live map may be dropped.
        if (inRoom.size === 0 && this.connected.get(roomId) === inRoom) this.connected.delete(roomId);
      }
      set.delete(subscriber);
      if (set.size === 0) this.subscribers.delete(roomId);
      else if (!isStage) this.schedulePresence(roomId);
    };
    try {
      await this.ensureListening();
    } catch (error) {
      release();
      throw error;
    }
    return release;
  }

  /** Asks every open stream to end (shutdown). Each one unsubscribes itself, so the totals fall to zero. */
  closeAll() {
    for (const set of [...this.subscribers.values()]) for (const subscriber of [...set]) subscriber.onClose?.();
  }

  stats() {
    return { streams: this.total, rooms: this.subscribers.size };
  }
}

export const hub = () => singleton("realtime-hub", () => new Hub());
