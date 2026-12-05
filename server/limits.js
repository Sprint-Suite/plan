// @ts-check
/**
 * Resource limits for the plan service, and the limiter primitives they use.
 * These are server-side only; none of them is part of validatePlan. Every
 * limit can be overridden per server instance (tests).
 */

const MAX_DOC_BYTES = 1024 * 1024;
const MAX_FRAME_BYTES = MAX_DOC_BYTES + 64 * 1024;

export const LIMITS = Object.freeze({
  maxDocBytes: MAX_DOC_BYTES, // UTF-8 JSON size of one plan document
  maxFrameBytes: MAX_FRAME_BYTES, // any op derived from a permitted doc fits
  maxCreateBodyBytes: 2 * MAX_DOC_BYTES, // POST /api/plans body: a starting board plus envelope
  // Outbound backlog before a slow reader is cut. Must exceed the largest frame
  // (a full state frame), or a healthy joiner is cut by the frame after it.
  maxBufferedBytes: 2 * MAX_FRAME_BYTES,
  opRate: 20, opBurst: 40,
  cursorRate: 40, cursorBurst: 60,
  upgradeRate: 50, upgradeBurst: 100,
  maxRoomSockets: 50, maxTotalSockets: 500, maxPendingUpgrades: 100,
  maxPlanNameLength: 80,
  maxConcurrentTurnstile: 20,
  createPerAddressPerHour: 10,
  createGlobalPerHour: 200,
  maxLivePlans: 5000,
  maxParticipantsPerPlan: 200,
  maxNameLength: 40,
  // Server pings keep idle room tunnels open through proxies; a socket that
  // misses a whole interval without a pong is cut.
  pingIntervalMs: 30_000,
  planIdleMs: 30 * 24 * 3600 * 1000, // a plan with no edit for this long is closed
  idleSweepMs: 3_600_000,
  // Sockets that have upgraded but not yet been admitted by a hello.
  helloTimeoutMs: 5000,
  maxHelloBytes: 4096,
  unauthPerAddress: 20,
  unauthGlobal: 500,
});

/**
 * Defaults to a monotonic clock, and never refills by negative time, so a
 * wall-clock step backwards cannot drain the bucket.
 * @param {{ rate: number, burst: number, now?: () => number }} opts  rate per second
 * @returns {{ take: () => boolean }}
 */
export function createTokenBucket({ rate, burst, now = () => performance.now() }) {
  let tokens = burst;
  let last = now();
  return {
    take() {
      const t = now();
      tokens = Math.min(burst, tokens + (Math.max(0, t - last) / 1000) * rate);
      last = t;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    },
  };
}

/**
 * At most `max` events per key in any rolling `windowMs`. Every call sweeps
 * expired timestamps across all keys, so idle keys do not accumulate.
 * check() only tests; record() spends; allow() does both. reserve() holds a
 * slot that counts against `max` until it is settled once: commit() records
 * the event, release() gives the slot back. It returns null when full.
 * @param {{ max: number, windowMs: number, now?: () => number }} opts
 */
export function createWindowLimiter({ max, windowMs, now = Date.now }) {
  /** @type {Map<string, number[]>} */
  const events = new Map();
  /** @type {Map<string, number>} */
  const held = new Map();
  const sweep = (/** @type {number} */ t) => {
    for (const [key, times] of events) {
      const live = times.filter((x) => t - x < windowMs);
      if (live.length) events.set(key, live);
      else events.delete(key);
    }
  };
  const hold = (/** @type {string} */ key, /** @type {number} */ d) => {
    const n = (held.get(key) ?? 0) + d;
    if (n > 0) held.set(key, n);
    else held.delete(key);
  };
  const check = (/** @type {string} */ key) => {
    sweep(now());
    return (events.get(key)?.length ?? 0) + (held.get(key) ?? 0) < max;
  };
  const record = (/** @type {string} */ key) => {
    events.set(key, [...(events.get(key) ?? []), now()]);
  };
  /** @param {string} key */
  const reserve = (key) => {
    if (!check(key)) return null;
    hold(key, 1);
    let settled = false;
    const settle = (/** @type {boolean} */ spend) => {
      if (settled) return;
      settled = true;
      hold(key, -1);
      if (spend) record(key);
    };
    return { commit: () => settle(true), release: () => settle(false) };
  };
  return {
    check,
    record,
    reserve,
    allow(/** @type {string} */ key) {
      if (!check(key)) return false;
      record(key);
      return true;
    },
    size: () => events.size,
  };
}

/**
 * Counts sockets that have upgraded but not been admitted. admit() returns a
 * release function (idempotent, so every exit path may call it), or null when
 * the per-key or global cap is reached.
 * @param {{ perKey: number, global: number }} caps
 */
export function createUnauthGate({ perKey, global }) {
  /** @type {Map<string, number>} */
  const byKey = new Map();
  let total = 0;
  /** @param {string} key @returns {(() => void) | null} */
  const admit = (key) => {
    const held = byKey.get(key) ?? 0;
    if (total >= global || held >= perKey) return null;
    byKey.set(key, held + 1);
    total++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      total--;
      const left = (byKey.get(key) ?? 1) - 1;
      if (left > 0) byKey.set(key, left);
      else byKey.delete(key);
    };
  };
  return { admit, size: () => total };
}
