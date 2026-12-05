// @ts-check
/**
 * Idle room connections are kept alive by server pings (so proxies in front of
 * the service never see a silent tunnel), and a connection that stops
 * answering is cleaned up.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";

import { startTestServer, seedPlan, teamHello, TEST_ORIGIN } from "./helpers/plan-harness.js";

const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

// Closed after each test, pass or fail, so a failure cannot hang the run.
const opened = /** @type {Array<() => void>} */ ([]);
afterEach(() => { for (const close of opened.splice(0)) close(); });

async function boot() {
  const { db, server } = await startTestServer({ limits: { pingIntervalMs: 50 } });
  opened.push(() => { server.close(); if (db.open) db.close(); });
  const plan = seedPlan(db);
  return { db, server, plan };
}

/** Resolves once admitted (the welcome frame). */
function join(/** @type {any} */ server, /** @type {any} */ plan, /** @type {any} */ opts = {}) {
  return new Promise((resolve) => {
    const ws = new WebSocket(server.url, { origin: TEST_ORIGIN, ...opts });
    opened.unshift(() => ws.terminate());
    const client = { ws, pings: 0, closed: false };
    ws.on("open", () => ws.send(JSON.stringify({ type: "hello", ...teamHello(plan, "x") })));
    ws.on("ping", () => { client.pings++; });
    ws.on("close", () => { client.closed = true; });
    ws.once("message", () => resolve(client));
  });
}

test("an idle connection that answers pings stays open", async () => {
  const { server, plan } = await boot();
  const c = /** @type {any} */ (await join(server, plan));
  await wait(400);
  assert.ok(c.pings >= 3, `expected regular pings, got ${c.pings}`);
  assert.equal(c.closed, false);
  assert.equal(server.socketCount(plan.planId), 1);
});

test("a connection that stops answering pings is cut off", async () => {
  const { server, plan } = await boot();
  await join(server, plan, { autoPong: false });
  await wait(400);
  assert.equal(server.socketCount(plan.planId), 0);
});
