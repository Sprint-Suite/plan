// @ts-check
/**
 * Closing and 30-day idle expiry go through the hub, so a deleted plan never
 * leaves live sockets editing a cached copy.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

import { loadPlanMeta } from "../server/db.js";
import { LIMITS } from "../server/limits.js";
import { sweepIdlePlans } from "../server/room-hub.js";
import { startTestServer, seedPlan, join, teamHello } from "./helpers/plan-harness.js";

const IDLE = LIMITS.planIdleMs;
const T0 = 1_800_000_000_000;

const opened = /** @type {Array<() => void>} */ ([]);
afterEach(() => { for (const close of opened.splice(0)) close(); });

/** A server on an injected wall clock, with one plan last edited at T0. */
async function boot() {
  const clock = { t: T0 };
  const t = await startTestServer({ wallNow: () => clock.t });
  opened.push(() => { t.server.close(); t.db.close(); });
  const plan = seedPlan(t.db);
  setLastEdit(t.db, plan.planId, T0);
  return { ...t, plan, clock, hub: t.server.hub };
}

/** @param {any} db @param {string} id @param {number} at */
function setLastEdit(db, id, at) {
  db.prepare("UPDATE plans SET last_edit_at = ? WHERE id = ?").run(at, id);
}

/** @param {string} wsUrl @param {any} plan @param {string} name */
async function joined(wsUrl, plan, name) {
  const c = await join(wsUrl, teamHello(plan, name));
  opened.unshift(() => c.ws.terminate());
  return c;
}

/** @param {any} c @param {string} opId @param {any} op */
const sendOp = (c, opId, op) => c.ws.send(JSON.stringify({ type: "op", opId, op }));
/** @param {any} c @param {string} opId */
const ackFor = (c, opId) => c.frames.find((/** @type {any} */ f) => f.type === "op" && f.opId === opId);

test("close broadcasts closed, closes sockets and deletes the plan", async () => {
  const { db, wsUrl, plan, hub, server } = await boot();
  const a = await joined(wsUrl, plan, "Ann");
  const b = await joined(wsUrl, plan, "Bob");
  assert.equal(hub.close(plan.planId), true);
  for (const c of [a, b]) {
    await c.next("closed");
    assert.equal(await c.closed, 1000);
  }
  assert.equal(loadPlanMeta(db, plan.planId), null);
  assert.equal(server.cacheSize(), 0);
  assert.equal(hub.close(plan.planId), false, "a second close is a no-op");
});

test("a join racing a close is refused not_found", async () => {
  const { wsUrl, plan, hub } = await boot();
  const joining = join(wsUrl, teamHello(plan, "Ann"));
  hub.close(plan.planId);
  await assert.rejects(joining, { refused: "not_found" });
});

test("an edit racing a close is never acked", async () => {
  const { wsUrl, plan, hub } = await boot();
  const c = await joined(wsUrl, plan, "Ann");
  sendOp(c, "o1", { type: "SET_PLAN_TITLE", payload: "Late" });
  hub.close(plan.planId);
  await c.next("closed");
  await c.closed;
  assert.equal(ackFor(c, "o1"), undefined);
});

test("an edit at the idle cutoff is refused and closes the plan", async () => {
  const { db, wsUrl, plan, clock } = await boot();
  const c = await joined(wsUrl, plan, "Ann");
  clock.t = T0 + IDLE;
  sendOp(c, "o1", { type: "SET_PLAN_TITLE", payload: "Revive" });
  await c.next("closed");
  assert.equal(await c.closed, 1000);
  assert.equal(ackFor(c, "o1"), undefined);
  assert.equal(loadPlanMeta(db, plan.planId), null);
});

test("the sweep keeps a plan edited after the cutoff was read", async () => {
  const { db, wsUrl, plan, clock, hub } = await boot();
  const c = await joined(wsUrl, plan, "Ann");
  const idleCutoff = T0;
  clock.t = T0 + 1000;
  sendOp(c, "o1", { type: "SET_PLAN_TITLE", payload: "Fresh" });
  await c.next("op");
  assert.equal(hub.close(plan.planId, { idleCutoff }), false);
  assert.equal(c.ws.readyState, c.ws.OPEN);
  sendOp(c, "o2", { type: "SET_PLAN_TITLE", payload: "Still here" });
  assert.equal((await c.next("op")).opId, "o2");
  assert.notEqual(loadPlanMeta(db, plan.planId), null);
});

test("sweepIdlePlans closes only plans idle at the cutoff", async () => {
  const { db, wsUrl, plan, hub } = await boot();
  const fresh = seedPlan(db);
  setLastEdit(db, fresh.planId, T0 + 1);
  const c = await joined(wsUrl, plan, "Ann");
  assert.equal(sweepIdlePlans({ hub, db, now: T0 + IDLE, limits: LIMITS }), 1);
  await c.next("closed");
  assert.equal(loadPlanMeta(db, plan.planId), null);
  assert.notEqual(loadPlanMeta(db, fresh.planId), null);
});

test("joining an expired plan refuses not_found and deletes it", async () => {
  const { db, wsUrl, plan, clock, server } = await boot();
  clock.t = T0 + IDLE;
  await assert.rejects(join(wsUrl, teamHello(plan, "Ann")), { refused: "not_found" });
  assert.equal(loadPlanMeta(db, plan.planId), null);
  assert.equal(server.cacheSize(), 0);
  assert.equal(server.socketCount(plan.planId), 0);
});

test("an expired join gives back its connection slot", async () => {
  const clock = { t: T0 };
  const t = await startTestServer({ wallNow: () => clock.t, limits: { maxTotalSockets: 1 } });
  opened.push(() => { t.server.close(); t.db.close(); });
  const expired = seedPlan(t.db);
  setLastEdit(t.db, expired.planId, T0 - IDLE);
  await assert.rejects(join(t.wsUrl, teamHello(expired, "Ann")), { refused: "not_found" });
  const live = seedPlan(t.db);
  setLastEdit(t.db, live.planId, T0);
  await joined(t.wsUrl, live, "Bob");
});

test("repeated identical SET_PLAN_TITLE and EDIT_EPIC ops do not extend retention", async () => {
  const { db, wsUrl, plan, clock } = await boot();
  const c = await joined(wsUrl, plan, "Ann");
  clock.t = T0 + 1000;
  sendOp(c, "o1", { type: "SET_PLAN_TITLE", payload: "Same" });
  sendOp(c, "o2", { type: "ADD_EPIC", payload: { id: "e1", title: "Epic" } });
  sendOp(c, "o3", { type: "EDIT_EPIC", payload: { id: "e1", title: "Epic 2" } });
  for (let i = 0; i < 3; i++) await c.next("op");
  const edited = loadPlanMeta(db, plan.planId)?.lastEditAt;
  assert.equal(edited, T0 + 1000);
  for (const [n, op] of /** @type {const} */ ([["o4", { type: "SET_PLAN_TITLE", payload: "Same" }], ["o5", { type: "EDIT_EPIC", payload: { id: "e1", title: "Epic 2" } }]])) {
    clock.t += 1000;
    sendOp(c, n, op);
    assert.equal((await c.next("op")).opId, n);
    assert.equal(loadPlanMeta(db, plan.planId)?.lastEditAt, edited);
  }
});
