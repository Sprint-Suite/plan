// @ts-check
/**
 * Resource limits on the plan service, each exercised against a real server
 * instance with small overridden limits and an injectable clock. Creation
 * limits are covered in create-plan.test.js.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

import { openDb, loadPlan } from "../server/db.js";
import { applyOp } from "../server/rooms.js";
import { createInitialState, reduce } from "../public/js/store.js";
import { createRoomStore } from "../public/js/sync-client.js";
import { startTestServer, seedPlan, join as hello, openSocket, helloTransport, teamHello, until } from "./helpers/plan-harness.js";

function clock() {
  let t = 1_000_000;
  return { now: () => t, advance: (/** @type {number} */ ms) => { t += ms; } };
}

// Everything a test opens is closed after it, pass or fail, so a failing test
// can never keep the file's event loop alive.
const opened = { servers: /** @type {any[]} */ ([]), sockets: /** @type {any[]} */ ([]), dbs: /** @type {any[]} */ ([]) };
afterEach(() => {
  for (const ws of opened.sockets.splice(0)) ws.terminate();
  for (const server of opened.servers.splice(0)) server.close();
  for (const db of opened.dbs.splice(0)) if (db.open) db.close();
});

/** Boot with two seeded plans, `plan` and `plan2`; `realDb` is the database behind a wrapped `db`. @param {any} [opts] */
async function boot({ doc = undefined, realDb = undefined, ...serverOpts } = {}) {
  const t = await startTestServer(serverOpts);
  const db = realDb ?? t.db;
  opened.servers.push(t.server);
  opened.dbs.push(db);
  return { db, server: t.server, wsUrl: t.wsUrl, plan: seedPlan(db, doc), plan2: seedPlan(db) };
}

/** Join `p` and track the socket for cleanup. @param {any} t @param {any} [p] @param {string} [name] */
async function join(t, p = t.plan, name = "x") {
  const c = await hello(t.wsUrl, teamHello(p, name));
  opened.sockets.push(c.ws);
  return c;
}

const op = (/** @type {string} */ opId, /** @type {any} */ o) => JSON.stringify({ type: "op", opId, op: o });
const titleOp = (/** @type {string} */ opId, /** @type {string} */ title) => op(opId, { type: "SET_PLAN_TITLE", payload: title });
const of = (/** @type {any} */ c, /** @type {string} */ type) => c.frames.filter((/** @type {any} */ f) => f.type === type);

// --- document size -----------------------------------------------------------

test("applyOp measures the document in UTF-8 bytes, not characters", () => {
  const db = openDb(":memory:");
  const { planId } = seedPlan(db);
  const room = /** @type {any} */ (loadPlan(db, planId));
  const limits = { maxDocBytes: 20_000 };
  const clk = { now: Date.now(), cutoff: 0 };
  assert.equal(applyOp(db, room, { type: "SET_PLAN_TITLE", payload: "a".repeat(8000) }, limits, clk).ok, true);
  const multibyte = applyOp(db, room, { type: "SET_PLAN_TITLE", payload: "€".repeat(8000) }, limits, clk);
  assert.equal(multibyte.ok, false);
  assert.equal(room.version, 1);
  assert.equal(/** @type {any} */ (loadPlan(db, planId)).version, 1);
  db.close();
});

test("a plan holding a 70 KiB summary can still be edited (frame cap fits any permitted op)", async () => {
  const doc = reduce(createInitialState("2026-01-05"), { type: "ADD_STORY", payload: { id: "s", title: "S", summary: "y".repeat(70 * 1024), points: 1, epicId: null } });
  const t = await boot({ doc });
  const transport = helloTransport(t.wsUrl, teamHello(t.plan, "x"));
  const acks = /** @type {any[]} */ ([]);
  const store = createRoomStore({ transport: { ...transport, onMessage: (cb) => transport.onMessage((m) => { if (m.type === "op") acks.push(m); cb(m); }) } });
  await until(() => Object.hasOwn(store.getState().stories, "s"));
  store.dispatch({ type: "EDIT_STORY", payload: { id: "s", title: "S", summary: "y".repeat(70 * 1024) + "z", points: 1, epicId: null } });
  await until(() => acks.length === 1, 3000);
  store.close();
});

// --- frames and rates --------------------------------------------------------

test("an oversized frame closes only that socket", async () => {
  const t = await boot({ limits: { maxFrameBytes: 1000 } });
  const a = await join(t);
  const b = await join(t);
  a.ws.send(titleOp("1", "x".repeat(2000)));
  assert.equal(await a.closed, 1009);
  b.ws.send(titleOp("2", "ok"));
  await until(() => of(b, "op").length === 1);
});

test("ops past the per-socket bucket are nacked and accepted again after refill", async () => {
  const c = clock();
  const t = await boot({ limits: { opRate: 1, opBurst: 2 }, now: c.now });
  const a = await join(t);
  for (const id of ["1", "2", "3"]) a.ws.send(titleOp(id, `t${id}`));
  await until(() => of(a, "op").length + of(a, "nack").length === 3);
  assert.deepEqual(of(a, "nack").map((/** @type {any} */ n) => n.opId), ["3"]);
  c.advance(1000);
  a.ws.send(titleOp("4", "t4"));
  await until(() => of(a, "op").length === 3);
});

test("cursor positions are rate limited and repeated 'gone' frames relay once", async () => {
  const c = clock();
  const t = await boot({ limits: { cursorRate: 1, cursorBurst: 2 }, now: c.now });
  const a = await join(t);
  const b = await join(t);
  for (let i = 0; i < 4; i++) a.ws.send(JSON.stringify({ type: "cursor", x: 0.1 * i, y: 0.5 }));
  for (let i = 0; i < 5; i++) a.ws.send(JSON.stringify({ type: "cursor", gone: true }));
  a.ws.send(titleOp("fence", "f")); // ordering fence: everything before it has been handled
  await until(() => of(b, "op").length === 1);
  const cursors = of(b, "cursor");
  assert.equal(cursors.filter((/** @type {any} */ f) => !f.gone).length, 2, "positions past the bucket dropped");
  assert.equal(cursors.filter((/** @type {any} */ f) => f.gone).length, 1, "the visible cursor is removed exactly once");
});

test("the name is trimmed, and one over 40 characters is refused", async () => {
  const t = await boot();
  const a = await join(t, t.plan, "  " + "n".repeat(40) + " ");
  const presence = await a.next("presence");
  assert.equal(presence.participants[0].name, "n".repeat(40));
  await assert.rejects(join(t, t.plan, "n".repeat(41)), { refused: "not_found" });
});

// --- connections -------------------------------------------------------------

test("a room refuses sockets beyond its cap, and the service beyond its total", async () => {
  const t = await boot({ limits: { maxRoomSockets: 2, maxTotalSockets: 3 } });
  await join(t);
  await join(t);
  await assert.rejects(join(t), { refused: "busy" }, "room full");
  await join(t, t.plan2);
  await assert.rejects(join(t, t.plan2), { refused: "busy" }, "service full");
});

test("upgrades beyond the pending ceiling are refused", async () => {
  const t = await boot({ limits: { maxPendingUpgrades: 0 } });
  await assert.rejects(join(t), { status: 503 });
});

test("an exhausted upgrade bucket refuses before any database work", async () => {
  const c = clock();
  const real = openDb(":memory:");
  const reads = { n: 0 };
  const counted = new Proxy(real, {
    get(target, k) {
      if (k === "prepare") return (/** @type {string} */ sql) => { reads.n++; return target.prepare(sql); };
      const v = /** @type {any} */ (target)[k];
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  const t = await boot({ db: counted, realDb: real, now: c.now, limits: { upgradeRate: 1, upgradeBurst: 1 } });
  await join(t);
  const before = reads.n;
  await assert.rejects(openSocket(t.wsUrl).opened, { status: 503 });
  assert.equal(reads.n, before);
  c.advance(1000);
  await join(t);
});

// --- one authoritative room object, and eviction ------------------------------

test("a joiner whose hello arrives late sees commits made while it waited", async () => {
  const t = await boot();
  const a = await join(t);
  const late = openSocket(t.wsUrl);
  opened.sockets.push(late.ws);
  await late.opened;
  a.ws.send(titleOp("1", "during-hello"));
  await until(() => of(a, "op").length === 1);
  late.ws.send(JSON.stringify({ type: "hello", ...teamHello(t.plan, "late") }));
  const state = await late.next("state");
  assert.equal(state.doc.meta.title, "during-hello");
  assert.equal(state.version, 1);
  late.ws.send(titleOp("2", "from-late"));
  a.ws.send(titleOp("3", "from-a"));
  await until(() => of(a, "op").length === 3 && of(late, "op").length === 2);
  assert.deepEqual(of(a, "op").map((/** @type {any} */ f) => f.version), [1, 2, 3]);
  assert.equal(/** @type {any} */ (loadPlan(t.db, t.plan.planId)).version, 3);
});

test("rejected joins never populate the room cache", async () => {
  const t = await boot();
  await assert.rejects(hello(t.wsUrl, { ...teamHello(t.plan, "x"), teamSecret: t.plan2.teamSecret }), { refused: "not_found" });
  await assert.rejects(hello(t.wsUrl, { ...teamHello(t.plan, "x"), name: "" }), { refused: "not_found" });
  assert.equal(t.server.cacheSize(), 0);
});

test("the last leave evicts the room, and a rejoin reloads it with its changes", async () => {
  const t = await boot();
  const a = await join(t);
  assert.equal(t.server.cacheSize(), 1);
  a.ws.send(titleOp("1", "kept"));
  await until(() => of(a, "op").length === 1);
  a.ws.close();
  await until(() => t.server.cacheSize() === 0);
  const b = await join(t);
  assert.equal(b.state.doc.meta.title, "kept");
});

// --- backpressure -------------------------------------------------------------

test("a broadcast recipient that stops reading is cut off", async () => {
  const t = await boot({ limits: { maxBufferedBytes: 1024 * 1024, opRate: 10_000, opBurst: 10_000 } });
  const a = await join(t);
  const b = await join(t);
  let bClosed = false;
  b.closed.then(() => { bClosed = true; });
  /** @type {any} */ (b.ws)._socket.pause();
  // Flow-controlled: the reading sender waits for its own acks after each batch
  // of 5 (300 KB), so its backlog stays under the limit however loaded the
  // machine is, while the paused recipient falls ever further behind.
  for (let i = 0; i < 1000; i++) {
    a.ws.send(titleOp(String(i), "x".repeat(60 * 1024)));
    if (i % 5 === 4) await until(() => of(a, "op").length === i + 1, 10_000);
  }
  await until(() => bClosed || t.server.socketCount(t.plan.planId) === 1, 10_000);
  await until(() => of(a, "op").length === 1000, 10_000);
  assert.equal(t.server.socketCount(t.plan.planId), 1, "the reading sender is still connected");
  assert.equal(a.ws.readyState, a.ws.OPEN);
});

test("a sender that stops reading its own nacks is cut off", async () => {
  const c = clock();
  const t = await boot({ limits: { maxBufferedBytes: 16 * 1024, opRate: 0.001, opBurst: 0 }, now: c.now });
  const a = await join(t);
  /** @type {any} */ (a.ws)._socket.pause();
  const frame = titleOp("op_padding_to_make_each_nack_bigger_000000000000000000000", "x");
  for (let i = 0; i < 40_000; i++) a.ws.send(frame);
  await until(() => t.server.socketCount(t.plan.planId) === 0, 10_000);
});

test("a client that floods pings but never reads is cut off (pongs are guarded too)", async () => {
  const t = await boot({ limits: { maxBufferedBytes: 16 * 1024 } });
  const a = await join(t);
  /** @type {any} */ (a.ws)._socket.pause();
  const payload = Buffer.alloc(125, 1);
  for (let i = 0; i < 40_000; i++) a.ws.ping(payload);
  await until(() => t.server.socketCount(t.plan.planId) === 0, 10_000);
});
