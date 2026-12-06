// @ts-check
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";

import { startTestServer, seedPlan, join, teamHello, wait } from "./helpers/plan-harness.js";
import { loadPlan } from "../server/db.js";

const cleanups = /** @type {Array<() => void>} */ ([]);
afterEach(() => { for (const c of cleanups.splice(0)) c(); });

async function boot() {
  const t = await startTestServer();
  cleanups.push(() => { t.server.close(); t.db.close(); });
  return { ...t, plan: seedPlan(t.db) };
}

/** @param {string} wsUrl @param {any} hello */
async function joined(wsUrl, hello) {
  const c = await join(wsUrl, hello);
  cleanups.unshift(() => c.ws.terminate());
  return c;
}

const facHello = (/** @type {any} */ plan, /** @type {string} */ name) => ({ planId: plan.planId, facilitatorSecret: plan.facilitatorSecret, name });
const cmd = (/** @type {any} */ c, /** @type {string} */ name, reqId = "r1") => c.ws.send(JSON.stringify({ type: "command", reqId, name }));
const within = (/** @type {Promise<any>} */ p, ms = 2000) =>
  Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error("socket not closed")), ms).unref())]);

/** Replace a WebSocket prototype method on server-side sockets only, restored in cleanup. @param {"send" | "close" | "terminate"} name @param {(original: Function) => Function} wrap */
function patchServerSockets(name, wrap) {
  const original = WebSocket.prototype[name];
  const patched = wrap(original);
  cleanups.push(() => { WebSocket.prototype[name] = original; });
  WebSocket.prototype[name] = /** @type {any} */ (function (/** @type {any[]} */ ...args) {
    return (/** @type {any} */ (this))._isServer ? patched.apply(this, args) : original.apply(this, args);
  });
}

test("a member's endSession is forbidden and nobody is removed", async () => {
  const { wsUrl, plan, server } = await boot();
  const f = await joined(wsUrl, facHello(plan, "Fay"));
  const m = await joined(wsUrl, teamHello(plan, "Mia"));
  cmd(m, "endSession");
  assert.deepEqual(await m.next("commandResult"), { type: "commandResult", reqId: "r1", ok: false, reason: "forbidden" });
  await wait(50);
  assert.equal(m.frames.some((/** @type {any} */ x) => x.type === "ended"), false);
  assert.equal(f.frames.some((/** @type {any} */ x) => x.type === "teamLink"), false);
  assert.equal(server.socketCount(plan.planId), 2);
});

test("endSession cuts every member socket, keeps every Facilitator socket, and sends survivors the new link", async () => {
  const { wsUrl, plan, server } = await boot();
  const f1 = await joined(wsUrl, facHello(plan, "Fay"));
  const f2 = await joined(wsUrl, facHello(plan, "Gus"));
  const m1 = await joined(wsUrl, teamHello(plan, "Mia"));
  const m2 = await joined(wsUrl, { planId: plan.planId, participantToken: m1.welcome.participantToken });
  const n = await joined(wsUrl, teamHello(plan, "Ned"));
  cmd(f1, "endSession");
  const r = await f1.next("commandResult");
  assert.equal(r.ok, true);
  assert.match(r.link, new RegExp(`^/plan/${plan.planId}#t=[A-Za-z0-9_-]{43}$`));
  for (const c of [m1, m2, n]) {
    await c.next("ended");
    assert.equal(await within(c.closed), 1000);
  }
  assert.equal((await f1.next("teamLink")).link, r.link);
  assert.equal((await f2.next("teamLink")).link, r.link);
  await wait(50);
  assert.equal(server.socketCount(plan.planId), 2);
  assert.equal(f1.frames.some((/** @type {any} */ x) => x.type === "ended"), false);
});

test("after endSession a removed token, and the old team link, are both refused not_found", async () => {
  const { wsUrl, plan } = await boot();
  const f = await joined(wsUrl, facHello(plan, "Fay"));
  const m = await joined(wsUrl, teamHello(plan, "Mia"));
  cmd(f, "endSession");
  assert.equal((await f.next("commandResult")).ok, true);
  await within(m.closed);
  await assert.rejects(join(wsUrl, { planId: plan.planId, participantToken: m.welcome.participantToken }), { refused: "not_found" });
  await assert.rejects(join(wsUrl, teamHello(plan, "Mia")), { refused: "not_found" });
});

test("after endSession the current Facilitator link admits and a stale one does not", async () => {
  const { wsUrl, plan } = await boot();
  const f = await joined(wsUrl, facHello(plan, "Fay"));
  cmd(f, "newFacilitatorLink", "r0");
  const rotated = await f.next("commandResult");
  cmd(f, "endSession");
  assert.equal((await f.next("commandResult")).ok, true);
  const current = await joined(wsUrl, { planId: plan.planId, facilitatorSecret: rotated.link.split("#f=")[1], name: "Co" });
  assert.equal(current.welcome.isFacilitator, true);
  await assert.rejects(join(wsUrl, facHello(plan, "Old")), { refused: "not_found" });
});

test("a removed socket whose close is a no-op still cannot apply an op", async () => {
  const { wsUrl, plan, db } = await boot();
  const f = await joined(wsUrl, facHello(plan, "Fay"));
  const m = await joined(wsUrl, teamHello(plan, "Mia"));
  patchServerSockets("close", () => () => {});
  cmd(f, "endSession");
  assert.equal((await f.next("commandResult")).ok, true);
  await m.next("ended");
  m.ws.send(JSON.stringify({ type: "op", opId: "late", op: { type: "SET_PLAN_TITLE", payload: "Hijacked" } }));
  await wait(100);
  assert.equal(f.frames.some((/** @type {any} */ x) => x.type === "op" && x.opId === "late"), false);
  assert.notEqual(loadPlan(db, plan.planId)?.doc.meta.title, "Hijacked");
});

test("a removed socket whose ended send throws is terminated, and the other removed sockets are still cut", async () => {
  const { wsUrl, plan } = await boot();
  const f = await joined(wsUrl, facHello(plan, "Fay"));
  const m = await joined(wsUrl, teamHello(plan, "Mia"));
  const n = await joined(wsUrl, teamHello(plan, "Ned"));
  let thrown = false;
  patchServerSockets("send", (original) => function (/** @type {any} */ data, /** @type {any[]} */ ...rest) {
    if (!thrown && typeof data === "string" && data.startsWith('{"type":"ended"')) {
      thrown = true;
      throw new Error("injected");
    }
    return original.call(this, data, ...rest);
  });
  cmd(f, "endSession");
  assert.equal((await f.next("commandResult")).ok, true);
  await within(m.closed);
  await within(n.closed);
  assert.equal(thrown, true);
});

test("a failed transaction reports failed and removes nobody", async () => {
  const { wsUrl, plan, db } = await boot();
  const f = await joined(wsUrl, facHello(plan, "Fay"));
  const m = await joined(wsUrl, teamHello(plan, "Mia"));
  const prepare = db.prepare.bind(db);
  db.prepare = (/** @type {string} */ sql) => {
    if (sql.startsWith("DELETE FROM participants")) throw new Error("injected");
    return prepare(sql);
  };
  cmd(f, "endSession");
  assert.deepEqual(await f.next("commandResult"), { type: "commandResult", reqId: "r1", ok: false, reason: "failed" });
  db.prepare = prepare;
  assert.equal(m.ws.readyState, WebSocket.OPEN);
  const again = await joined(wsUrl, { planId: plan.planId, participantToken: m.welcome.participantToken });
  assert.equal(again.welcome.isFacilitator, false);
});

test("a removed socket whose close is a no-op receives no later updates", async () => {
  const { wsUrl, plan, server } = await boot();
  const f = await joined(wsUrl, facHello(plan, "Fay"));
  const m = await joined(wsUrl, teamHello(plan, "Mia"));
  patchServerSockets("close", () => () => {});
  cmd(f, "endSession");
  assert.equal((await f.next("commandResult")).ok, true);
  await m.next("ended");
  assert.equal(server.socketCount(plan.planId), 1);
  f.ws.send(JSON.stringify({ type: "op", opId: "after", op: { type: "SET_PLAN_TITLE", payload: "Day two" } }));
  assert.equal((await f.next("op")).opId, "after");
  await wait(50);
  assert.equal(m.frames.some((/** @type {any} */ x) => x.type === "op" && x.opId === "after"), false);
});

test("when both send and terminate throw on one removed socket, the others are still cut and the issuer hears one ok:true", async () => {
  const { wsUrl, plan } = await boot();
  const f = await joined(wsUrl, facHello(plan, "Fay"));
  const m = await joined(wsUrl, teamHello(plan, "Mia"));
  const n = await joined(wsUrl, teamHello(plan, "Ned"));
  let sendThrown = false;
  let terminateThrown = false;
  patchServerSockets("send", (original) => function (/** @type {any} */ data, /** @type {any[]} */ ...rest) {
    if (!sendThrown && typeof data === "string" && data.startsWith('{"type":"ended"')) { sendThrown = true; throw new Error("injected"); }
    return original.call(this, data, ...rest);
  });
  patchServerSockets("terminate", (original) => function () {
    if (!terminateThrown) { terminateThrown = true; throw new Error("injected"); }
    return original.call(this);
  });
  cmd(f, "endSession");
  assert.equal((await f.next("commandResult")).ok, true);
  const closedOne = await Promise.race([within(m.closed).then(() => "m"), within(n.closed).then(() => "n")]);
  assert.ok(closedOne);
  await wait(50);
  assert.equal(f.frames.filter((/** @type {any} */ x) => x.type === "commandResult").length, 1);
  assert.equal(terminateThrown, true);
});

test("a throwing ok:true reply is not followed by a failed reply", async () => {
  const { wsUrl, plan } = await boot();
  const f = await joined(wsUrl, facHello(plan, "Fay"));
  const m = await joined(wsUrl, teamHello(plan, "Mia"));
  let thrown = false;
  patchServerSockets("send", (original) => function (/** @type {any} */ data, /** @type {any[]} */ ...rest) {
    if (!thrown && typeof data === "string" && data.startsWith('{"type":"commandResult"')) { thrown = true; throw new Error("injected"); }
    return original.call(this, data, ...rest);
  });
  cmd(f, "endSession");
  await within(m.closed);
  await wait(100);
  assert.equal(thrown, true);
  assert.equal(f.frames.some((/** @type {any} */ x) => x.type === "commandResult"), false);
});
