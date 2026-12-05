// @ts-check
import { test, after } from "node:test";
import assert from "node:assert/strict";

import { openDb, loadPlan, loadPlanMeta, findParticipant, isFacilitator, countPlans } from "../server/db.js";
import { hashSecret } from "../server/secrets.js";
import { clientAddress } from "../server/client-address.js";
import { startServer } from "../server/server.js";
import { createInitialState, reduce } from "../public/js/store.js";

const SECRET = /^[A-Za-z0-9_-]{43}$/;
const stub = { calls: 0, verdict: /** @type {any} */ ({ ok: true }) };
const verifyTurnstile = async () => { stub.calls++; return stub.verdict; };
const reset = () => { stub.calls = 0; stub.verdict = { ok: true }; };

const opened = [];
async function boot(extra = {}) {
  const db = openDb(":memory:");
  const server = await startServer({
    db, serveStatic: false,
    verifyTurnstile, turnstileSiteKey: "site-key-1", ...extra,
  });
  opened.push(server);
  return { db, server, base: server.httpUrl };
}
after(() => opened.forEach((s) => s.close()));

const valid = { planName: "Q1", yourName: "Dana", turnstileToken: "tok" };
async function post(base, body) {
  const res = await fetch(`${base}/api/plans`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

/** A populated, valid plan (a story placed in sprint 0). */
function populatedPlan(version = 3) {
  let doc = reduce(createInitialState("2026-01-05"), { type: "ADD_STORY", payload: { id: "S1", title: "Imported", summary: "", points: 5, epicId: null } });
  doc = reduce(doc, { type: "MOVE_STORY", payload: { storyId: "S1", target: { kind: "sprint", index: 0 }, beforeId: null } });
  return { ...doc, meta: { ...doc.meta, schemaVersion: version }, lastReturnedStoryIds: ["stale"] };
}

test("creates a plan whose facilitator secret and participant token authenticate", async () => {
  reset();
  const { db, base } = await boot();
  const { status, json } = await post(base, valid);
  assert.equal(status, 201);
  for (const k of ["teamSecret", "facilitatorSecret", "participantToken"]) assert.match(json[k], SECRET);
  const meta = /** @type {any} */ (loadPlanMeta(db, json.planId));
  assert.equal(meta.facilitatorHash, hashSecret(json.facilitatorSecret));
  const p = /** @type {any} */ (findParticipant(db, json.planId, hashSecret(json.participantToken)));
  assert.ok(p);
  assert.equal(isFacilitator(db, p.id, json.planId), true);
});

test("the plan name becomes the plan title, stored literally", async () => {
  reset();
  const { db, base } = await boot();
  const name = '<b>Q1 "plan" 🚀</b>';
  const { json } = await post(base, { ...valid, planName: name });
  assert.equal(/** @type {any} */ (loadPlan(db, json.planId)).doc.meta.title, name);
});

test("a saved board seeds the plan", async () => {
  reset();
  const { db, base } = await boot();
  const { status, json } = await post(base, { ...valid, plan: populatedPlan() });
  assert.equal(status, 201);
  const doc = /** @type {any} */ (loadPlan(db, json.planId)).doc;
  assert.ok("S1" in doc.stories);
  assert.equal(doc.sprints[0].placedStoryIds.includes("S1"), true);
  assert.deepEqual(doc.lastReturnedStoryIds, []);
});

test("a schema-v2 saved board is stored migrated to the current schema", async () => {
  reset();
  const { db, base } = await boot();
  const { status, json } = await post(base, { ...valid, plan: populatedPlan(2) });
  assert.equal(status, 201);
  const stored = JSON.parse(/** @type {any} */ (db.prepare("SELECT plan_json FROM plans WHERE id = ?").get(json.planId)).plan_json);
  assert.equal(stored.meta.schemaVersion, 3);
  assert.ok("S1" in stored.stories);
});

test("an invalid saved board is 400 invalid_plan and nothing is created", async () => {
  reset();
  const { db, base } = await boot();
  const { status, json } = await post(base, { ...valid, plan: { meta: { schemaVersion: 3 } } });
  assert.equal(status, 400);
  assert.equal(json.error, "invalid_plan");
  assert.equal(countPlans(db), 0);
});

test("a blank plan starts on a Monday after the server date", async () => {
  reset();
  const { db, base } = await boot();
  const { json } = await post(base, valid);
  const start = /** @type {any} */ (loadPlan(db, json.planId)).doc.sprints[0].startDate;
  assert.notEqual(start, "2026-01-05");
  assert.equal(new Date(`${start}T00:00:00Z`).getUTCDay(), 1);
  assert.ok(start > new Date().toISOString().slice(0, 10));
});

test("turnstile rejected -> 403, unavailable -> 503, nothing created", async () => {
  const { db, base } = await boot();
  reset(); stub.verdict = { ok: false, reason: "rejected" };
  const a = await post(base, valid);
  reset(); stub.verdict = { ok: false, reason: "unavailable" };
  const b = await post(base, valid);
  assert.deepEqual([a.status, a.json.error], [403, "turnstile_rejected"]);
  assert.deepEqual([b.status, b.json.error], [503, "turnstile_unavailable"]);
  assert.equal(countPlans(db), 0);
});

test("without a configured verifier creation fails closed", async () => {
  const db = openDb(":memory:");
  const server = await startServer({ db, serveStatic: false });
  opened.push(server);
  const { status, json } = await post(server.httpUrl, valid);
  assert.deepEqual([status, json.error], [503, "turnstile_unavailable"]);
  assert.equal(countPlans(db), 0);
});

test("a throwing verifier is treated as unavailable", async () => {
  const { base } = await boot({ verifyTurnstile: async () => { throw new Error("boom"); } });
  const { status, json } = await post(base, valid);
  assert.deepEqual([status, json.error], [503, "turnstile_unavailable"]);
});

test("a bad shape -> 400 before turnstile is called", async () => {
  reset();
  const { base } = await boot();
  const bad = [
    { ...valid, yourName: "  " }, { ...valid, yourName: undefined }, { ...valid, planName: "x".repeat(81) },
    { ...valid, turnstileToken: "" }, { ...valid, turnstileToken: "t".repeat(2049) },
    { ...valid, plan: [] }, { ...valid, plan: "x" },
  ];
  for (const b of bad) assert.equal((await post(base, b)).status, 400);
  assert.equal(stub.calls, 0);
});

test("the 11th creation from one address in an hour -> 429", async () => {
  reset();
  let t = 0;
  const { base } = await boot({ now: () => t, limits: { createGlobalPerHour: 1000 } });
  for (let i = 0; i < 10; i++) assert.equal((await post(base, valid)).status, 201);
  const over = await post(base, valid);
  assert.deepEqual([over.status, over.json.error], [429, "rate_limited"]);
  t += 60 * 60 * 1000 + 1;
  assert.equal((await post(base, valid)).status, 201);
});

test("a rejected attempt does not spend the rate limit", async () => {
  reset();
  const { base } = await boot({ limits: { createPerAddressPerHour: 1 } });
  stub.verdict = { ok: false, reason: "rejected" };
  assert.equal((await post(base, valid)).status, 403);
  stub.verdict = { ok: true };
  assert.equal((await post(base, valid)).status, 201);
});

test("the global hourly cap and the live-plan cap refuse creation", async () => {
  reset();
  const g = await boot({ limits: { createGlobalPerHour: 1 } });
  assert.equal((await post(g.base, valid)).status, 201);
  assert.equal((await post(g.base, valid)).json.error, "rate_limited");
  const c = await boot({ limits: { maxLivePlans: 1 } });
  assert.equal((await post(c.base, valid)).status, 201);
  const full = await post(c.base, valid);
  assert.deepEqual([full.status, full.json.error], [503, "at_capacity"]);
});

test("concurrent verifications beyond the ceiling -> 503 busy", async () => {
  reset();
  /** @type {(v: any) => void} */ let release = () => {};
  const gate = new Promise((r) => { release = r; });
  let entered = false;
  const { base } = await boot({ verifyTurnstile: async () => { entered = true; await gate; return { ok: true }; }, limits: { maxConcurrentTurnstile: 1 } });
  const first = post(base, valid);
  for (let i = 0; i < 100 && !entered; i++) await new Promise((r) => setTimeout(r, 10));
  const second = await post(base, valid);
  assert.deepEqual([second.status, second.json.error], [503, "busy"]);
  release(null);
  assert.equal((await first).status, 201);
});

/**
 * Fire `n` creations at once against a verifier that blocks until `admitted`
 * of them are inside it (or 2 s pass), then lets them all go.
 * @param {number} n @param {number} admitted @param {any} limits
 */
async function concurrentCreations(n, admitted, limits) {
  /** @type {(v: any) => void} */ let open = () => {};
  const gate = new Promise((r) => { open = r; });
  let entered = 0;
  const { db, base } = await boot({ verifyTurnstile: async () => { entered++; await gate; return { ok: true }; }, limits: { maxConcurrentTurnstile: 1000, ...limits } });
  const posts = Array.from({ length: n }, () => post(base, valid));
  for (let i = 0; i < 200 && entered < admitted; i++) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 50));
  open(null);
  const statuses = (/** @type {any[]} */ (await Promise.all(posts))).map((r) => r.status);
  return { db, statuses };
}

test("concurrent creations cannot overrun the per-address cap", async () => {
  reset();
  const { statuses } = await concurrentCreations(15, 10, { createPerAddressPerHour: 10, createGlobalPerHour: 1000 });
  assert.equal(statuses.filter((s) => s === 201).length, 10);
  assert.equal(statuses.filter((s) => s === 429).length, 5);
});

test("concurrent creations cannot overrun the live-plan cap", async () => {
  reset();
  const { db, statuses } = await concurrentCreations(8, 3, { maxLivePlans: 3 });
  assert.equal(statuses.filter((s) => s === 201).length, 3);
  assert.equal(statuses.filter((s) => s === 503).length, 5);
  assert.equal(countPlans(db), 3);
});

test("a failed creation gives its reservation back", async () => {
  reset();
  const { base } = await boot({ limits: { createPerAddressPerHour: 1, maxLivePlans: 1 } });
  stub.verdict = { ok: false, reason: "unavailable" };
  assert.equal((await post(base, valid)).status, 503);
  assert.equal((await post(base, { ...valid, plan: { bogus: true } })).status, 503);
  stub.verdict = { ok: true };
  assert.equal((await post(base, { ...valid, plan: { bogus: true } })).status, 400);
  assert.equal((await post(base, valid)).status, 201);
  assert.equal((await post(base, valid)).json.error, "rate_limited");
});

test("x-real-ip is trusted only from loopback", () => {
  const req = (/** @type {string} */ peer, /** @type {any} */ real) => ({ socket: { remoteAddress: peer }, headers: real === undefined ? {} : { "x-real-ip": real } });
  assert.equal(clientAddress(req("127.0.0.1", "9.9.9.9")), "9.9.9.9");
  assert.equal(clientAddress(req("::1", "9.9.9.9")), "9.9.9.9");
  assert.equal(clientAddress(req("10.0.0.5", "9.9.9.9")), "10.0.0.5");
  assert.equal(clientAddress(req("127.0.0.1", undefined)), "127.0.0.1");
  assert.equal(clientAddress(req("127.0.0.1", ["1.1.1.1", "2.2.2.2"])), "127.0.0.1");
  assert.equal(clientAddress(req("127.0.0.1", "1.1.1.1, 2.2.2.2")), "127.0.0.1");
});

test("a body over the limit -> 413 before turnstile", async () => {
  reset();
  const { base } = await boot({ limits: { maxCreateBodyBytes: 200 } });
  const { status, json } = await post(base, { ...valid, planName: "x".repeat(500) });
  assert.deepEqual([status, json.error], [413, "too_large"]);
  assert.equal(stub.calls, 0);
});

test("a plan over the document limit -> 413", async () => {
  reset();
  const { base } = await boot({ limits: { maxDocBytes: 100 } });
  const { status, json } = await post(base, valid);
  assert.deepEqual([status, json.error], [413, "too_large"]);
});

test("malformed JSON -> 400 invalid_request without echoing the body", async () => {
  reset();
  const { base } = await boot();
  const res = await fetch(`${base}/api/plans`, { method: "POST", headers: { "content-type": "application/json" }, body: '{"yourName": "SECRETISH' });
  const text = await res.text();
  assert.equal(res.status, 400);
  assert.doesNotMatch(text, /SECRETISH/);
});

test("GET /api/config returns the site key", async () => {
  const { base } = await boot();
  const res = await fetch(`${base}/api/config`);
  assert.deepEqual(await res.json(), { turnstileSiteKey: "site-key-1" });
});

test("a storage failure after verification -> 500 internal, no secrets or messages, server stays up", async () => {
  reset();
  const { db, base } = await boot();
  db.prepare("DROP TABLE participants").run();
  const res = await fetch(`${base}/api/plans`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(valid) });
  const text = await res.text();
  assert.equal(res.status, 500);
  assert.deepEqual(JSON.parse(text), { error: "internal" });
  assert.equal((await fetch(`${base}/api/config`)).status, 200);
});
