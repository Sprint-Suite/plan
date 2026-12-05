// @ts-check
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

import { startTestServer, seedPlan, join, teamHello, wait } from "./helpers/plan-harness.js";
import { isFacilitator } from "../server/db.js";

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

test("a non-facilitator's close is forbidden and the plan survives", async () => {
  const { wsUrl, plan, db } = await boot();
  const m = await joined(wsUrl, teamHello(plan, "Mia"));
  cmd(m, "close");
  const r = await m.next("commandResult");
  assert.deepEqual(r, { type: "commandResult", reqId: "r1", ok: false, reason: "forbidden" });
  await wait(50);
  assert.ok(db.prepare("SELECT 1 FROM plans WHERE id = ?").get(plan.planId));
  assert.equal(m.frames.some((/** @type {any} */ f) => f.type === "closed"), false);
});

test("a facilitator's close ends the plan for everyone", async () => {
  const { wsUrl, plan, db } = await boot();
  const f = await joined(wsUrl, facHello(plan, "Fay"));
  const m = await joined(wsUrl, teamHello(plan, "Mia"));
  cmd(f, "close");
  assert.equal((await f.next("commandResult")).ok, true);
  await m.next("closed");
  assert.equal(db.prepare("SELECT 1 FROM plans WHERE id = ?").get(plan.planId), undefined);
});

test("newTeamLink: the old team secret no longer admits, joined members stay, facilitators receive the new link", async () => {
  const { wsUrl, plan } = await boot();
  const f1 = await joined(wsUrl, facHello(plan, "Fay"));
  const f2 = await joined(wsUrl, facHello(plan, "Gus"));
  const m = await joined(wsUrl, teamHello(plan, "Mia"));
  cmd(f1, "newTeamLink");
  const r = await f1.next("commandResult");
  assert.equal(r.ok, true);
  assert.match(r.link, new RegExp(`^/plan/${plan.planId}#t=[A-Za-z0-9_-]{43}$`));
  assert.notEqual(r.link, `/plan/${plan.planId}#t=${plan.teamSecret}`);
  assert.equal((await f1.next("teamLink")).link, r.link);
  assert.equal((await f2.next("teamLink")).link, r.link);
  await assert.rejects(join(wsUrl, teamHello(plan, "Late")), { refused: "not_found" });
  await join(wsUrl, { planId: plan.planId, teamSecret: r.link.split("#t=")[1], name: "New" }).then((c) => c.ws.terminate());
  assert.equal(m.ws.readyState, 1);
  assert.equal(m.frames.some((/** @type {any} */ f) => f.type === "teamLink"), false);
});

test("newFacilitatorLink demotes the other facilitator live", async () => {
  const { wsUrl, plan } = await boot();
  const a = await joined(wsUrl, facHello(plan, "Ann"));
  const b = await joined(wsUrl, facHello(plan, "Bob"));
  cmd(a, "newFacilitatorLink");
  const r = await a.next("commandResult");
  assert.match(r.link, new RegExp(`^/plan/${plan.planId}#f=[A-Za-z0-9_-]{43}$`));
  assert.deepEqual(await b.next("role"), { type: "role", isFacilitator: false });
  assert.equal(a.frames.some((/** @type {any} */ f) => f.type === "role"), false);
  cmd(b, "close", "r2");
  assert.equal((await b.next("commandResult")).reason, "forbidden");
  cmd(a, "newTeamLink", "r3");
  assert.equal((await a.next("commandResult")).ok, true);
});

test("sockets sharing one participant token are demoted together", async () => {
  const { wsUrl, plan } = await boot();
  const b1 = await joined(wsUrl, facHello(plan, "Bob"));
  const b2 = await joined(wsUrl, { planId: plan.planId, participantToken: b1.welcome.participantToken });
  const a = await joined(wsUrl, facHello(plan, "Ann"));
  cmd(a, "newFacilitatorLink");
  await a.next("commandResult");
  assert.equal((await b1.next("role")).isFacilitator, false);
  assert.equal((await b2.next("role")).isFacilitator, false);
});

test("a demoted socket's cached state is not trusted", async () => {
  const { wsUrl, plan, db } = await boot();
  const f = await joined(wsUrl, facHello(plan, "Fay"));
  db.prepare("UPDATE plans SET facilitator_gen = facilitator_gen + 1 WHERE id = ?").run(plan.planId);
  assert.equal(isFacilitator(db, f.welcome.participantId, plan.planId), false);
  cmd(f, "newTeamLink");
  assert.equal((await f.next("commandResult")).reason, "forbidden");
});

test("the old facilitator link no longer promotes after rotation", async () => {
  const { wsUrl, plan } = await boot();
  const a = await joined(wsUrl, facHello(plan, "Ann"));
  cmd(a, "newFacilitatorLink");
  const r = await a.next("commandResult");
  await assert.rejects(join(wsUrl, facHello(plan, "Old")), { refused: "not_found" });
  const n = await joined(wsUrl, { planId: plan.planId, facilitatorSecret: r.link.split("#f=")[1], name: "New" });
  assert.equal(n.welcome.isFacilitator, true);
});

test("malformed command frames are ignored", async () => {
  const { wsUrl, plan } = await boot();
  const f = await joined(wsUrl, facHello(plan, "Fay"));
  f.ws.send(JSON.stringify({ type: "command", name: "close" }));
  f.ws.send(JSON.stringify({ type: "command", reqId: "x".repeat(65), name: "close" }));
  f.ws.send(JSON.stringify({ type: "command", reqId: "r", name: "nope" }));
  cmd(f, "newTeamLink", "ok");
  assert.equal((await f.next("commandResult")).reqId, "ok");
  assert.equal(f.frames.filter((/** @type {any} */ x) => x.type === "commandResult").length, 1);
});
