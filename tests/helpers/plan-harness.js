// @ts-check
/**
 * Socket-test harness: a server with an allowed test Origin and a stubbed
 * Turnstile, seeded plans with known secrets, and hello-authenticated joins.
 */
import { WebSocket } from "ws";

import { openDb, createPlan } from "../../server/db.js";
import { newPlanId, newSecret, hashSecret } from "../../server/secrets.js";
import { startServer } from "../../server/server.js";
import { createInitialState } from "../../public/js/store.js";

export const TEST_ORIGIN = "http://test.local";

/** @param {any} [opts] startServer options; `db` replaces the in-memory database. */
export async function startTestServer(opts = {}) {
  const db = opts.db ?? openDb(":memory:");
  const server = await startServer({
    verifyTurnstile: async () => ({ ok: true }),
    allowedOrigins: [TEST_ORIGIN],
    ...opts,
    db,
  });
  return { server, db, httpUrl: server.httpUrl, wsUrl: server.url };
}

/** @param {any} db @param {any} [doc] */
export function seedPlan(db, doc = createInitialState("2026-01-05")) {
  const planId = newPlanId();
  const teamSecret = newSecret();
  const facilitatorSecret = newSecret();
  createPlan(db, { id: planId, teamSecret, facilitatorHash: hashSecret(facilitatorSecret), doc, now: Date.now() });
  return { planId, teamSecret, facilitatorSecret };
}

/**
 * A socket that records every frame. `next(type)` resolves the oldest frame of
 * that type (or types) not already taken; `closed` resolves with the close code.
 * @param {string} wsUrl @param {{ origin?: string | null }} [opts]
 */
export function openSocket(wsUrl, { origin = TEST_ORIGIN } = {}) {
  const ws = new WebSocket(wsUrl, origin === null ? {} : { origin });
  const frames = /** @type {any[]} */ ([]);
  const taken = new Set();
  ws.on("message", (d) => frames.push(JSON.parse(d.toString())));
  ws.on("error", () => {});
  const closed = new Promise((resolve) => ws.on("close", (code) => resolve(code)));
  const opened = new Promise((resolve, reject) => {
    ws.on("open", resolve);
    ws.on("unexpected-response", (_req, res) => reject(Object.assign(new Error(`upgrade ${res.statusCode}`), { status: res.statusCode })));
  });
  /** @param {string | string[]} type one type, or any of several @param {number} [timeoutMs] @returns {Promise<any>} */
  const next = async (type, timeoutMs = 2000) => {
    const types = [type].flat();
    const t0 = Date.now();
    for (;;) {
      const f = frames.find((x) => types.includes(x.type) && !taken.has(x));
      if (f) { taken.add(f); return f; }
      if (Date.now() - t0 > timeoutMs) throw new Error(`no ${type} frame within ${timeoutMs} ms`);
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  return { ws, frames, next, opened, closed };
}

/**
 * Join with a hello. Resolves after the welcome and state frames; rejects with
 * `{ refused }` on a refused frame or `{ status }` when the upgrade fails.
 * @param {string} wsUrl @param {any} hello @param {{ origin?: string | null }} [opts]
 */
export async function join(wsUrl, hello, opts = {}) {
  const s = openSocket(wsUrl, opts);
  await s.opened;
  s.ws.send(JSON.stringify({ type: "hello", ...hello }));
  const first = await s.next(["welcome", "refused"]);
  if (first.type === "refused") {
    s.ws.terminate();
    throw Object.assign(new Error(`refused ${first.reason}`), { refused: first.reason });
  }
  const state = await s.next("state");
  return { ws: s.ws, welcome: first, state, next: s.next, frames: s.frames, closed: s.closed };
}

/** A team-secret hello for a seeded plan. @param {{ planId: string, teamSecret: string }} plan @param {string} name */
export const teamHello = (plan, name) => ({ planId: plan.planId, teamSecret: plan.teamSecret, name });

/**
 * A sync-client transport that sends the hello as soon as the socket opens.
 * @param {string} wsUrl @param {any} hello
 * @returns {import("../../public/js/sync-client.js").Transport}
 */
export function helloTransport(wsUrl, hello) {
  const ws = new WebSocket(wsUrl, { origin: TEST_ORIGIN });
  ws.on("open", () => ws.send(JSON.stringify({ type: "hello", ...hello })));
  ws.on("error", () => {});
  return {
    send: (m) => ws.send(JSON.stringify(m)),
    onMessage: (cb) => ws.on("message", (d) => cb(JSON.parse(d.toString()))),
    onOpen: (cb) => ws.on("open", cb),
    onClose: (cb) => ws.on("close", cb),
    close: () => ws.close(),
  };
}

/** Poll until `pred` holds. @param {() => boolean} pred */
export async function until(pred, ms = 2000) {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error("timeout waiting for condition");
    await new Promise((r) => setTimeout(r, 10));
  }
}

export const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
