// @ts-check
/**
 * The first websocket message: parsing a hello and admitting it against the
 * stored plan. Every credential failure is reported as not_found, so a caller
 * cannot tell a wrong secret from a missing plan. Never log a hello: it
 * carries secrets.
 */

import { loadPlanMeta, addParticipant, findParticipant, isFacilitator, promoteToFacilitator, PlanFullError } from "./db.js";
import { newSecret, hashSecret, matchesHash } from "./secrets.js";

/**
 * @typedef {{ type: "hello", planId: string, name?: string, participantToken?: string, teamSecret?: string, facilitatorSecret?: string }} HelloMsg
 * @typedef {{ ok: true, participantId: string, name: string, isFacilitator: boolean, participantToken?: string, promoted?: boolean } | { ok: false, reason: "not_found" | "full" | "expired" }} Admission
 */

const PLAN_ID = /^[A-Za-z0-9_-]{22}$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const CREDENTIALS = ["participantToken", "teamSecret", "facilitatorSecret"];
const KEYS = new Set(["type", "planId", "name", ...CREDENTIALS]);
const NOT_FOUND = /** @type {const} */ ({ ok: false, reason: "not_found" });

/** @param {string} raw @returns {any} */
function parseObject(raw) {
  try {
    const m = JSON.parse(raw);
    return m !== null && typeof m === "object" && !Array.isArray(m) ? m : null;
  } catch {
    return null;
  }
}

/** Every credential present has the secret shape, and at least one is present. @param {any} m */
function credentialsWellFormed(m) {
  const present = CREDENTIALS.filter((k) => Object.hasOwn(m, k));
  return present.length > 0 && present.every((k) => typeof m[k] === "string" && SECRET.test(m[k]));
}

/**
 * The trimmed name, undefined when absent, or null when invalid.
 * @param {any} m @param {number} max @returns {string | undefined | null}
 */
function parseName(m, max) {
  if (!Object.hasOwn(m, "name")) return m.participantToken === undefined ? null : undefined;
  if (typeof m.name !== "string") return null;
  const name = m.name.trim();
  return name.length > 0 && name.length <= max ? name : null;
}

/** @param {any} m */
function wellFormed(m) {
  if (!m || m.type !== "hello" || !Object.keys(m).every((k) => KEYS.has(k))) return false;
  return typeof m.planId === "string" && PLAN_ID.test(m.planId) && credentialsWellFormed(m);
}

/**
 * @param {string} raw the frame text
 * @param {{ maxHelloBytes: number, maxNameLength: number }} limits
 * @returns {HelloMsg | null}
 */
export function parseHello(raw, limits) {
  if (typeof raw !== "string" || Buffer.byteLength(raw, "utf8") > limits.maxHelloBytes) return null;
  const m = parseObject(raw);
  if (!wellFormed(m)) return null;
  const name = parseName(m, limits.maxNameLength);
  if (name === null) return null;
  /** @type {HelloMsg} */
  const msg = { type: "hello", planId: m.planId };
  for (const k of CREDENTIALS) if (m[k] !== undefined) /** @type {any} */ (msg)[k] = m[k];
  if (name !== undefined) msg.name = name;
  return msg;
}

/**
 * Checks every credential the hello presents. Returns the participant a token
 * names (null when there is no token), or false on any mismatch.
 * @param {any} db @param {HelloMsg} msg @param {NonNullable<ReturnType<typeof loadPlanMeta>>} meta
 */
function checkCredentials(db, msg, meta) {
  if (msg.teamSecret !== undefined && !matchesHash(msg.teamSecret, hashSecret(meta.teamSecret))) return false;
  if (msg.facilitatorSecret !== undefined && !matchesHash(msg.facilitatorSecret, meta.facilitatorHash)) return false;
  if (msg.participantToken === undefined) return null;
  return findParticipant(db, meta.id, hashSecret(msg.participantToken)) ?? false;
}

/** @param {any} db @param {HelloMsg} msg @param {number} now @param {number} max @returns {Admission} */
function createParticipant(db, msg, now, max) {
  const token = newSecret();
  const name = /** @type {string} */ (msg.name);
  const fac = msg.facilitatorSecret !== undefined;
  const { id } = addParticipant(db, { planId: msg.planId, tokenHash: hashSecret(token), name, isFacilitator: fac, now, max });
  return { ok: true, participantId: id, name, isFacilitator: fac, participantToken: token };
}

/** @param {any} db @param {HelloMsg} msg @param {number} now @param {{ planIdleMs: number, maxParticipantsPerPlan: number }} limits @returns {Admission} */
function admit(db, msg, now, limits) {
  const meta = loadPlanMeta(db, msg.planId);
  if (!meta) return NOT_FOUND;
  if (meta.lastEditAt <= now - limits.planIdleMs) return { ok: false, reason: "expired" };
  const participant = checkCredentials(db, msg, meta);
  if (participant === false) return NOT_FOUND;
  if (participant === null) return createParticipant(db, msg, now, limits.maxParticipantsPerPlan);
  const promoted = msg.facilitatorSecret !== undefined && !isFacilitator(db, participant.id, meta.id);
  if (promoted) promoteToFacilitator(db, participant.id);
  return { ok: true, participantId: participant.id, name: participant.name, isFacilitator: promoted || isFacilitator(db, participant.id, meta.id), promoted };
}

/**
 * A participant token wins for identity; a Facilitator secret alongside it
 * promotes that participant. Without a token a new participant is created.
 * Any unexpected storage error refuses (not_found) rather than admitting.
 * @param {any} db @param {HelloMsg} msg
 * @param {{ now: number, limits: { planIdleMs: number, maxParticipantsPerPlan: number } }} opts  now is wall-clock ms
 * @returns {Admission}
 */
export function admitHello(db, msg, { now, limits }) {
  try {
    return admit(db, msg, now, limits);
  } catch (e) {
    return e instanceof PlanFullError ? { ok: false, reason: "full" } : NOT_FOUND;
  }
}

/** The shareable path for a plan: kind "t" is the team link, "f" the Facilitator link. @param {string} planId @param {"t" | "f"} kind @param {string} secret */
export function planLink(planId, kind, secret) {
  return `/plan/${planId}#${kind}=${secret}`;
}

/**
 * The welcome frame. The team link goes only to a Facilitator, read fresh so a
 * rotated team secret reaches them on their next join.
 * @param {any} db @param {string} planId @param {Extract<Admission, { ok: true }>} admitted
 */
export function welcomeFrame(db, planId, admitted) {
  const frame = /** @type {any} */ ({ type: "welcome", participantId: admitted.participantId, isFacilitator: admitted.isFacilitator });
  if (admitted.participantToken) frame.participantToken = admitted.participantToken;
  const meta = admitted.isFacilitator ? loadPlanMeta(db, planId) : null;
  if (meta) frame.teamLink = planLink(planId, "t", meta.teamSecret);
  return frame;
}
