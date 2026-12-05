// @ts-check
/**
 * The rooms service's in-memory state: one authoritative document per active
 * room, the sockets in it, and connection accounting. A room is cached only
 * while it has an admitted socket and is evicted on the last leave, so failed
 * or rejected joins never populate the cache. Every outbound frame goes through
 * send(), which cuts off a socket whose backlog exceeds maxBufferedBytes.
 * Plans are deleted only through close(), so no socket outlives its plan.
 */

import { WebSocket } from "ws";
import { loadPlan, deletePlan, deleteIfIdle, listIdlePlanIds } from "./db.js";

/**
 * @param {{ db: import("better-sqlite3").Database, limits: typeof import("./limits.js").LIMITS }} opts
 */
export function createRoomHub({ db, limits }) {
  /** @type {Map<string, any>} */
  const rooms = new Map();
  /** @type {Map<string, Set<WebSocket>>} */
  const sockets = new Map();
  /** @type {Map<string, number>} admissions reserved but not yet attached */
  const reserved = new Map();
  /** @type {Set<string>} plans being closed; admission refuses them */
  const closing = new Set();
  let total = 0;

  const inRoom = (/** @type {string} */ id) => (sockets.get(id)?.size ?? 0) + (reserved.get(id) ?? 0);
  const evictIfEmpty = (/** @type {string} */ id) => {
    if (inRoom(id) > 0) return;
    sockets.delete(id);
    rooms.delete(id);
  };
  const bump = (/** @type {string} */ id, /** @type {number} */ d) => {
    const n = (reserved.get(id) ?? 0) + d;
    if (n > 0) reserved.set(id, n);
    else reserved.delete(id);
  };

  /** False (and the socket cut off) when it is closed or its backlog is over the limit. */
  const writable = (/** @type {WebSocket} */ ws) => {
    if (ws.readyState !== WebSocket.OPEN) return false;
    if (ws.bufferedAmount <= limits.maxBufferedBytes) return true;
    ws.terminate();
    return false;
  };
  const sendRaw = (/** @type {WebSocket} */ ws, /** @type {string} */ json) => { if (writable(ws)) ws.send(json); };

  /** Evict a deleted plan's room first, then tell and close each socket; one failing socket cannot stop the rest. */
  const shutdown = (/** @type {string} */ id) => {
    const set = sockets.get(id) ?? new Set();
    total -= set.size;
    sockets.delete(id);
    rooms.delete(id);
    const json = JSON.stringify({ type: "closed" });
    for (const ws of set) {
      try {
        sendRaw(ws, json);
        ws.close(1000);
      } catch {
        ws.terminate();
      }
    }
  };

  return {
    /** @param {WebSocket} ws @param {any} msg */
    send: (ws, msg) => sendRaw(ws, JSON.stringify(msg)),

    /** Answer a ping, echoing its payload, under the same backlog guard. */
    pong: (/** @type {WebSocket} */ ws, /** @type {Buffer} */ data) => { if (writable(ws)) ws.pong(data); },

    /** Fan out to the room, optionally skipping one socket. */
    broadcast(/** @type {string} */ id, /** @type {any} */ msg, /** @type {WebSocket | null} */ except = null) {
      const json = JSON.stringify(msg);
      for (const ws of sockets.get(id) ?? []) if (ws !== except) sendRaw(ws, json);
    },

    /** Reserve a connection slot; false when the room or the service is full. */
    reserve(/** @type {string} */ id) {
      if (closing.has(id) || total >= limits.maxTotalSockets || inRoom(id) >= limits.maxRoomSockets) return false;
      total++;
      bump(id, 1);
      return true;
    },

    /** Give back a reservation whose handshake never completed. */
    release(/** @type {string} */ id) {
      total--;
      bump(id, -1);
      evictIfEmpty(id);
    },

    /**
     * Turn a reservation into an admitted socket and return the room's single
     * authoritative object (cached, or loaded now and cached). Throws, with the
     * reservation still held, if the stored plan is missing or cannot be loaded.
     * @param {string} id @param {WebSocket} ws
     */
    attach(id, ws) {
      if (!rooms.has(id)) {
        const loaded = loadPlan(db, id);
        if (!loaded) throw new Error(`plan ${id} not found`);
        rooms.set(id, loaded);
      }
      bump(id, -1);
      if (!sockets.has(id)) sockets.set(id, new Set());
      /** @type {Set<WebSocket>} */ (sockets.get(id)).add(ws);
      return rooms.get(id);
    },

    /** Remove an admitted socket; evict the room when it was the last one. */
    detach(/** @type {string} */ id, /** @type {WebSocket} */ ws) {
      const set = sockets.get(id);
      if (!set?.delete(ws)) return;
      total--;
      evictIfEmpty(id);
    },

    /**
     * Delete the plan and shut its room: run beforeShutdown, evict the cache,
     * broadcast closed, close every socket with 1000. With idleCutoff the
     * delete happens only if the plan is still idle at that cutoff. False when
     * no row was deleted (an edit won the race, or the plan was already gone);
     * the room then carries on. Once deleted, shutdown completes even if
     * beforeShutdown or a send throws; a beforeShutdown error is rethrown after.
     * Held reservations are left for their holders to release.
     * @param {string} id @param {{ idleCutoff?: number, beforeShutdown?: () => void }} [opts]
     */
    close(id, { idleCutoff, beforeShutdown } = {}) {
      if (closing.has(id)) return false;
      closing.add(id);
      try {
        const deleted = idleCutoff === undefined ? deletePlan(db, id) : deleteIfIdle(db, id, idleCutoff);
        if (!deleted) return false;
        try {
          beforeShutdown?.();
        } finally {
          shutdown(id);
        }
        return true;
      } finally {
        closing.delete(id);
      }
    },

    /**
     * One keepalive round: cut every socket that has not answered the last
     * ping, then ping the rest. Pongs mark a socket alive (markAlive).
     */
    sweepLiveness() {
      for (const set of sockets.values()) {
        for (const ws of set) {
          const w = /** @type {any} */ (ws);
          if (w.alive === false) {
            ws.terminate();
            continue;
          }
          w.alive = false;
          if (writable(ws)) ws.ping();
        }
      }
    },

    markAlive: (/** @type {WebSocket} */ ws) => { /** @type {any} */ (ws).alive = true; },

    /** The admitted sockets in a room (for presence and colour assignment). */
    members: (/** @type {string} */ id) => [...(sockets.get(id) ?? [])],

    /** The admitted sockets speaking for one stored participant. */
    membersOf: (/** @type {string} */ id, /** @type {string} */ participantId) =>
      [...(sockets.get(id) ?? [])].filter((ws) => /** @type {any} */ (ws).meta?.participantId === participantId),

    cacheSize: () => rooms.size,
    socketCount: (/** @type {string} */ id) => sockets.get(id)?.size ?? 0,
  };
}

/**
 * Close every plan idle at now - planIdleMs. Each delete re-checks the cutoff,
 * so a plan edited since the list was read is kept.
 * @param {{ hub: ReturnType<typeof createRoomHub>, db: import("better-sqlite3").Database, now: number, limits: { planIdleMs: number } }} opts  now is wall-clock ms
 * @returns {number} plans closed
 */
export function sweepIdlePlans({ hub, db, now, limits }) {
  const idleCutoff = now - limits.planIdleMs;
  return listIdlePlanIds(db, idleCutoff).filter((id) => hub.close(id, { idleCutoff })).length;
}
