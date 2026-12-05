// @ts-check
/**
 * The anonymous boundary: an upgrade is admitted only from an allowed Origin,
 * and a socket joins a plan only through a first-message hello whose
 * credentials match the stored plan.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";

import { loadPlan, findParticipant, isFacilitator } from "../server/db.js";
import { hashSecret, newPlanId, newSecret } from "../server/secrets.js";
import { parseHello, admitHello } from "../server/hello.js";
import { LIMITS } from "../server/limits.js";
import { startTestServer, seedPlan, join, openSocket, teamHello, until } from "./helpers/plan-harness.js";

const opened = /** @type {Array<() => void>} */ ([]);
afterEach(() => { for (const close of opened.splice(0)) close(); });

/** @param {any} [opts] */
async function boot(opts = {}) {
  const t = await startTestServer(opts);
  opened.push(() => { t.server.close(); t.db.close(); });
  const plan = seedPlan(t.db);
  return { ...t, plan };
}

/** @param {Promise<any>} p */
async function joined(p) {
  const c = await p;
  opened.unshift(() => c.ws.terminate());
  return c;
}

/** @param {any} db @param {string} planId */
const participantCount = (db, planId) => db.prepare("SELECT COUNT(*) AS n FROM participants WHERE plan_id = ?").get(planId).n;

test("team secret + name admits a new participant and issues a token", async () => {
  const { db, wsUrl, plan } = await boot();
  const c = await joined(join(wsUrl, teamHello(plan, "Ann")));
  assert.equal(c.welcome.isFacilitator, false);
  assert.match(c.welcome.participantToken, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(c.welcome.teamLink, undefined);
  assert.equal(c.state.version, 0);
  const p = /** @type {any} */ (findParticipant(db, plan.planId, hashSecret(c.welcome.participantToken)));
  assert.equal(p.id, c.welcome.participantId);
  assert.equal(p.name, "Ann");
  const presence = await c.next("presence");
  assert.deepEqual(Object.keys(presence.participants[0]).sort(), ["colour", "id", "name"]);
});

test("a returning participant token rejoins as the same participant without a new row", async () => {
  const { db, wsUrl, plan } = await boot();
  const first = await joined(join(wsUrl, teamHello(plan, "Ann")));
  const before = participantCount(db, plan.planId);
  const again = await joined(join(wsUrl, { planId: plan.planId, participantToken: first.welcome.participantToken }));
  assert.equal(again.welcome.participantId, first.welcome.participantId);
  assert.equal(again.welcome.participantToken, undefined);
  assert.equal(participantCount(db, plan.planId), before);
  const presence = await again.next("presence");
  assert.deepEqual(presence.participants.map((/** @type {any} */ p) => p.name), ["Ann", "Ann"]);
});

test("facilitator secret admits as facilitator and the welcome carries the team link", async () => {
  const { db, wsUrl, plan } = await boot();
  const c = await joined(join(wsUrl, { planId: plan.planId, facilitatorSecret: plan.facilitatorSecret, name: "Fay" }));
  assert.equal(c.welcome.isFacilitator, true);
  assert.equal(c.welcome.teamLink, `/plan/${plan.planId}#t=${plan.teamSecret}`);
  assert.equal(isFacilitator(db, c.welcome.participantId, plan.planId), true);
});

test("a facilitator secret alongside a participant token promotes that participant", async () => {
  const { db, wsUrl, plan } = await boot();
  const first = await joined(join(wsUrl, teamHello(plan, "Ann")));
  const token = first.welcome.participantToken;
  const again = await joined(join(wsUrl, { planId: plan.planId, participantToken: token, facilitatorSecret: plan.facilitatorSecret }));
  assert.equal(again.welcome.participantId, first.welcome.participantId);
  assert.equal(again.welcome.isFacilitator, true);
  assert.equal(participantCount(db, plan.planId), 1);
});

test("a promotion by Facilitator link reaches the participant's other open sockets with the team link", async () => {
  const { wsUrl, plan } = await boot();
  const first = await joined(join(wsUrl, teamHello(plan, "Ann")));
  const other = await joined(join(wsUrl, teamHello(plan, "Bob")));
  const token = first.welcome.participantToken;
  const promoted = await joined(join(wsUrl, { planId: plan.planId, participantToken: token, facilitatorSecret: plan.facilitatorSecret }));
  assert.deepEqual(await first.next("role"), { type: "role", isFacilitator: true, teamLink: `/plan/${plan.planId}#t=${plan.teamSecret}` });
  await joined(join(wsUrl, { planId: plan.planId, participantToken: token, facilitatorSecret: plan.facilitatorSecret }));
  await until(() => promoted.frames.filter((/** @type {any} */ f) => f.type === "presence").length >= 2);
  assert.equal(promoted.frames.some((/** @type {any} */ f) => f.type === "role"), false, "an existing Facilitator is not re-announced");
  assert.equal(first.frames.filter((/** @type {any} */ f) => f.type === "role").length, 1);
  assert.equal(other.frames.some((/** @type {any} */ f) => f.type === "role"), false);
});

test("wrong secret, unknown plan and malformed hello all refuse not_found", async () => {
  const { db, wsUrl, plan } = await boot();
  const cases = [
    { ...teamHello(plan, "Ann"), teamSecret: newSecret() },
    { ...teamHello(plan, "Ann"), planId: newPlanId() },
    { planId: plan.planId, participantToken: newSecret() },
    { planId: plan.planId, facilitatorSecret: newSecret(), name: "Mal" },
    { planId: plan.planId, name: "No credential" },
    { ...teamHello(plan, "Ann"), teamSecret: "short" },
    { ...teamHello(plan, "Ann"), planId: "../etc" },
    { ...teamHello(plan, "   ") },
    { planId: plan.planId, teamSecret: plan.teamSecret },
    { ...teamHello(plan, "Ann"), extra: 1 },
  ];
  for (const hello of cases) {
    await assert.rejects(join(wsUrl, hello), { refused: "not_found" }, JSON.stringify(Object.keys(hello)));
  }
  assert.equal(participantCount(db, plan.planId), 0);
});

test("a refused hello is followed by close 1008", async () => {
  const { wsUrl, plan } = await boot();
  const s = openSocket(wsUrl);
  await s.opened;
  s.ws.send(JSON.stringify({ type: "hello", ...teamHello(plan, "Ann"), teamSecret: newSecret() }));
  assert.equal((await s.next("refused")).reason, "not_found");
  assert.equal(await s.closed, 1008);
});

test("no hello within helloTimeoutMs closes 1008", async () => {
  const { server, wsUrl } = await boot({ limits: { helloTimeoutMs: 100 } });
  const s = openSocket(wsUrl);
  await s.opened;
  assert.equal(await s.closed, 1008);
  await until(() => server.unauthCount() === 0);
});

test("an op before hello is not applied", async () => {
  const { db, wsUrl, plan } = await boot();
  const s = openSocket(wsUrl);
  await s.opened;
  s.ws.send(JSON.stringify({ type: "op", opId: "1", op: { type: "SET_PLAN_TITLE", payload: "sneaky" } }));
  s.ws.send(JSON.stringify({ type: "hello", ...teamHello(plan, "Ann") }));
  assert.equal(await s.closed, 1008);
  const stored = /** @type {any} */ (loadPlan(db, plan.planId));
  assert.equal(stored.version, 0);
  assert.notEqual(stored.doc.meta.title, "sneaky");
  assert.equal(s.frames.some((f) => f.type === "welcome"), false);
});

test("a second hello after admission is ignored", async () => {
  const { db, wsUrl, plan } = await boot();
  const c = await joined(join(wsUrl, teamHello(plan, "Ann")));
  c.ws.send(JSON.stringify({ type: "hello", planId: plan.planId, facilitatorSecret: plan.facilitatorSecret, name: "Fay" }));
  c.ws.send(JSON.stringify({ type: "op", opId: "fence", op: { type: "SET_PLAN_TITLE", payload: "t" } }));
  await c.next("op");
  assert.equal(participantCount(db, plan.planId), 1);
  assert.equal(isFacilitator(db, c.welcome.participantId, plan.planId), false);
  assert.equal(c.frames.filter((f) => f.type === "welcome").length, 1);
});

test("missing or foreign Origin is refused at upgrade", async () => {
  const { wsUrl, plan } = await boot();
  await assert.rejects(join(wsUrl, teamHello(plan, "Ann"), { origin: null }), { status: 403 });
  await assert.rejects(join(wsUrl, teamHello(plan, "Ann"), { origin: "https://evil.example" }), { status: 403 });
  await joined(join(wsUrl, teamHello(plan, "Ann")));
});

test("with no allowed origins configured every upgrade is refused", async () => {
  const { wsUrl, plan } = await boot({ allowedOrigins: undefined });
  await assert.rejects(join(wsUrl, teamHello(plan, "Ann")), { status: 403 });
});

test("a hello just over maxHelloBytes is refused", async () => {
  const { wsUrl, plan } = await boot({ limits: { maxHelloBytes: 512 } });
  const s = openSocket(wsUrl);
  await s.opened;
  s.ws.send(JSON.stringify({ type: "hello", ...teamHello(plan, "Ann") }).padEnd(520, " "));
  assert.equal((await s.next("refused")).reason, "not_found");
  assert.equal(await s.closed, 1008);
  await joined(join(wsUrl, teamHello(plan, "Ann")));
});

test("an unadmitted socket is cut once it sends more than a hello's worth of bytes", async () => {
  const { server, wsUrl, plan } = await boot({ limits: { helloTimeoutMs: 10_000 } });
  const s = openSocket(wsUrl);
  await s.opened;
  // The header of a masked 100 KiB text frame and its first 8 KiB, never finished:
  // only the byte cap can end this socket before the hello timeout.
  const header = Buffer.alloc(14);
  header[0] = 0x81;
  header[1] = 0x80 | 127;
  header.writeBigUInt64BE(BigInt(100 * 1024), 2);
  const t0 = Date.now();
  /** @type {any} */ (s.ws)._socket.write(Buffer.concat([header, Buffer.alloc(8192, 0x20)]));
  await s.closed;
  assert.ok(Date.now() - t0 < 2000, "cut by the byte cap, not the hello timeout");
  await until(() => server.unauthCount() === 0);
  await joined(join(wsUrl, teamHello(plan, "Ann")));
});

test("a throw after attach terminates the socket and detaches it", async () => {
  const { server, wsUrl, plan } = await boot();
  const { WebSocket } = await import("ws");
  const original = WebSocket.prototype.send;
  WebSocket.prototype.send = function (/** @type {any} */ data, /** @type {any[]} */ ...rest) {
    if (typeof data === "string" && data.startsWith('{"type":"state"')) throw new Error("injected");
    return original.call(this, data, ...rest);
  };
  opened.push(() => { WebSocket.prototype.send = original; });
  const s = openSocket(wsUrl);
  await s.opened;
  s.ws.send(JSON.stringify({ type: "hello", ...teamHello(plan, "Ann") }));
  assert.equal(await s.closed, 1006);
  WebSocket.prototype.send = original;
  assert.equal(server.socketCount(plan.planId), 0);
  assert.equal(server.cacheSize(), 0);
  await joined(join(wsUrl, teamHello(plan, "Bob")));
});

test("the 21st unauthenticated socket from one address is refused", async () => {
  const { server, wsUrl, plan } = await boot();
  const pending = [];
  for (let i = 0; i < 20; i++) {
    const s = openSocket(wsUrl);
    opened.unshift(() => s.ws.terminate());
    await s.opened;
    pending.push(s);
  }
  assert.equal(server.unauthCount(), 20);
  await assert.rejects(openSocket(wsUrl).opened, { status: 503 });
  pending[0].ws.close();
  await until(() => server.unauthCount() === 19);
  await joined(join(wsUrl, teamHello(plan, "Ann")));
});

test("the global unauthenticated cap refuses at upgrade", async () => {
  const { wsUrl } = await boot({ limits: { unauthGlobal: 1 } });
  const s = openSocket(wsUrl);
  opened.unshift(() => s.ws.terminate());
  await s.opened;
  await assert.rejects(openSocket(wsUrl).opened, { status: 503 });
});

test("unauthenticated slots are released on admission, refusal and close", async () => {
  const { server, wsUrl, plan } = await boot();
  await joined(join(wsUrl, teamHello(plan, "Ann")));
  await assert.rejects(join(wsUrl, { ...teamHello(plan, "Ann"), teamSecret: newSecret() }), { refused: "not_found" });
  const s = openSocket(wsUrl);
  await s.opened;
  s.ws.terminate();
  await until(() => server.unauthCount() === 0);
});

test("the participant cap refuses full", async () => {
  const { wsUrl, plan } = await boot({ limits: { maxParticipantsPerPlan: 1 } });
  const first = await joined(join(wsUrl, teamHello(plan, "Ann")));
  await assert.rejects(join(wsUrl, teamHello(plan, "Bob")), { refused: "full" });
  await joined(join(wsUrl, { planId: plan.planId, participantToken: first.welcome.participantToken }));
});

test("a room at its socket cap refuses busy", async () => {
  const { wsUrl, plan } = await boot({ limits: { maxRoomSockets: 1 } });
  const first = await joined(join(wsUrl, teamHello(plan, "Ann")));
  await assert.rejects(join(wsUrl, { planId: plan.planId, participantToken: first.welcome.participantToken }), { refused: "busy" });
});

test("at the socket cap, repeated new joiners are refused busy without creating rows", async () => {
  const { db, wsUrl, plan } = await boot({ limits: { maxRoomSockets: 1 } });
  await joined(join(wsUrl, teamHello(plan, "Ann")));
  for (let i = 0; i < 5; i++) await assert.rejects(join(wsUrl, teamHello(plan, `Bob${i}`)), { refused: "busy" });
  assert.equal(participantCount(db, plan.planId), 1);
});

test("a refused hello gives back its reserved slot", async () => {
  const { wsUrl, plan } = await boot({ limits: { maxRoomSockets: 1 } });
  for (let i = 0; i < 3; i++) await assert.rejects(join(wsUrl, { ...teamHello(plan, "Mal"), teamSecret: newSecret() }), { refused: "not_found" });
  await joined(join(wsUrl, teamHello(plan, "Ann")));
});

test("a participant token from another plan is refused and creates nothing", async () => {
  const { db, wsUrl, plan } = await boot();
  const other = seedPlan(db);
  const a = await joined(join(wsUrl, teamHello(plan, "Ann")));
  await assert.rejects(join(wsUrl, { planId: other.planId, participantToken: a.welcome.participantToken }), { refused: "not_found" });
  assert.equal(participantCount(db, other.planId), 0);
});

test("a valid token with a wrong facilitator secret is refused and not promoted", async () => {
  const { db, wsUrl, plan } = await boot();
  const a = await joined(join(wsUrl, teamHello(plan, "Ann")));
  const hello = { planId: plan.planId, participantToken: a.welcome.participantToken, facilitatorSecret: newSecret() };
  await assert.rejects(join(wsUrl, hello), { refused: "not_found" });
  assert.equal(isFacilitator(db, a.welcome.participantId, plan.planId), false);
});

test("a join that fails to load its plan leaves no socket or slot behind", async () => {
  const { db, server, wsUrl, plan } = await boot({ limits: { maxTotalSockets: 1 } });
  const corrupt = seedPlan(db);
  db.prepare("UPDATE plans SET plan_json = '{' WHERE id = ?").run(corrupt.planId);
  await assert.rejects(join(wsUrl, teamHello(corrupt, "Ann")));
  assert.equal(server.socketCount(corrupt.planId), 0);
  await joined(join(wsUrl, teamHello(plan, "Ann")));
});

test("an expired plan is refused not_found at admission", async () => {
  const { db, wsUrl, plan } = await boot();
  db.prepare("UPDATE plans SET last_edit_at = ? WHERE id = ?").run(Date.now() - LIMITS.planIdleMs - 1000, plan.planId);
  await assert.rejects(join(wsUrl, teamHello(plan, "Ann")), { refused: "not_found" });
  assert.equal(participantCount(db, plan.planId), 0);
});

// --- the pure parse and admission functions ------------------------------------

test("parseHello accepts each credential shape and trims the name", () => {
  const planId = newPlanId();
  const s = newSecret();
  const parse = (/** @type {any} */ m) => parseHello(JSON.stringify({ type: "hello", planId, ...m }), LIMITS);
  assert.deepEqual(parse({ teamSecret: s, name: "  Ann " }), { type: "hello", planId, teamSecret: s, name: "Ann" });
  assert.ok(parse({ participantToken: s }));
  assert.ok(parse({ facilitatorSecret: s, name: "F" }));
  assert.equal(parse({ teamSecret: s, name: "n".repeat(LIMITS.maxNameLength + 1) }), null);
  assert.ok(parse({ teamSecret: s, name: "n".repeat(LIMITS.maxNameLength) }));
  assert.equal(parse({ teamSecret: s, name: 7 }), null);
  assert.equal(parse({ participantToken: [s] }), null);
  for (const raw of ["null", "[]", "{", '"hello"', JSON.stringify({ type: "op", planId, participantToken: s })]) {
    assert.equal(parseHello(raw, LIMITS), null, raw);
  }
});

test("admitHello reports an expired plan before checking credentials", () => {
  const db = /** @type {any} */ ({ prepare: () => ({ get: () => ({ id: "x", team_secret: "t", facilitator_hash: "h", facilitator_gen: 1, last_edit_at: 0 }) }) });
  const msg = { type: "hello", planId: newPlanId(), teamSecret: newSecret(), name: "Ann" };
  assert.deepEqual(admitHello(db, msg, { now: LIMITS.planIdleMs, limits: LIMITS }), { ok: false, reason: "expired" });
});

test("admitHello maps an unexpected storage error to not_found", async () => {
  const { db, plan } = await boot();
  db.exec("CREATE TRIGGER refuse_insert BEFORE INSERT ON participants BEGIN SELECT RAISE(ABORT, 'disk full'); END;");
  const result = admitHello(db, { type: "hello", ...teamHello(plan, "Ann") }, { now: Date.now(), limits: LIMITS });
  assert.deepEqual(result, { ok: false, reason: "not_found" });
});
