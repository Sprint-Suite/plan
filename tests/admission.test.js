// @ts-check
/** The join chain: which hellos a page load sends, and when a token is forgotten. */

import { test } from "node:test";
import assert from "node:assert/strict";

import { admitToPlan } from "../public/js/admission.js";

const PLAN = "AbCdEfGhIjKlMnOpQrStUv";
const TOKEN = "p".repeat(43);
const T = "t".repeat(43);
const F = "f".repeat(43);

function memoryStorage(entries = /** @type {Record<string, string>} */ ({})) {
  const m = new Map(Object.entries(entries));
  return { m, getItem: (/** @type {string} */ k) => m.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => { m.set(k, v); }, removeItem: (/** @type {string} */ k) => { m.delete(k); } };
}

/** A connect that answers each hello from a script and records what was sent. @param {any[]} outcomes */
function scripted(outcomes) {
  const sent = /** @type {any[]} */ ([]);
  const connect = async (/** @type {any} */ hello) => { sent.push(hello); return outcomes.shift() ?? { reason: "unexpected" }; };
  return { sent, connect };
}

const WELCOME = { welcome: { isFacilitator: false }, store: {} };
const promptName = async () => "Prompted";

test("a refused token + stale Facilitator secret retries with the token alone and keeps it", async () => {
  const local = memoryStorage({ [`sprintplan:pt:${PLAN}`]: TOKEN });
  const { sent, connect } = scripted([{ reason: "not_found" }, WELCOME]);
  const out = await admitToPlan({ planId: PLAN, frag: { facilitatorSecret: F }, local, connect, promptName });
  assert.equal(out.welcome, WELCOME.welcome);
  assert.equal(out.token, TOKEN);
  assert.deepEqual(sent, [
    { type: "hello", planId: PLAN, participantToken: TOKEN, facilitatorSecret: F },
    { type: "hello", planId: PLAN, participantToken: TOKEN },
  ]);
  assert.equal(local.getItem(`sprintplan:pt:${PLAN}`), TOKEN);
});

test("a token refused alone too is forgotten, then the link's secret joins fresh (three hellos at most)", async () => {
  const local = memoryStorage({ [`sprintplan:pt:${PLAN}`]: TOKEN });
  const { sent, connect } = scripted([{ reason: "not_found" }, { reason: "not_found" }, { reason: "not_found" }]);
  const out = await admitToPlan({ planId: PLAN, frag: { facilitatorSecret: F }, local, connect, promptName });
  assert.equal(out.reason, "not_found");
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[2], { type: "hello", planId: PLAN, name: "Prompted", facilitatorSecret: F });
  assert.equal(local.getItem(`sprintplan:pt:${PLAN}`), null);
});

test("a refused token with only a team link is not retried alone", async () => {
  const local = memoryStorage({ [`sprintplan:pt:${PLAN}`]: TOKEN, "sprintplan:name": "Ann" });
  const { sent, connect } = scripted([{ reason: "not_found" }, WELCOME]);
  const out = await admitToPlan({ planId: PLAN, frag: { teamSecret: T }, local, connect, promptName });
  assert.deepEqual(sent, [
    { type: "hello", planId: PLAN, participantToken: TOKEN },
    { type: "hello", planId: PLAN, name: "Ann", teamSecret: T },
  ]);
  assert.equal(out.name, "Ann");
});

test("a busy or lost token join keeps the token", async () => {
  for (const reason of ["busy", "lost"]) {
    const local = memoryStorage({ [`sprintplan:pt:${PLAN}`]: TOKEN });
    const { sent, connect } = scripted([{ reason }]);
    assert.equal((await admitToPlan({ planId: PLAN, frag: { facilitatorSecret: F }, local, connect, promptName })).reason, reason);
    assert.equal(sent.length, 1);
    assert.equal(local.getItem(`sprintplan:pt:${PLAN}`), TOKEN);
  }
});

test("no token and no secret is not_found without a hello; blocked storage still joins by link", async () => {
  const { sent, connect } = scripted([WELCOME]);
  assert.deepEqual(await admitToPlan({ planId: PLAN, frag: {}, local: null, connect, promptName }), { reason: "not_found", hadToken: false });
  assert.equal(sent.length, 0);
  const out = await admitToPlan({ planId: PLAN, frag: { facilitatorSecret: F }, local: null, connect, promptName });
  assert.equal(out.welcome, WELCOME.welcome);
  assert.deepEqual(sent, [{ type: "hello", planId: PLAN, name: "Prompted", facilitatorSecret: F }]);
});

test("a refused token is cleared only if it is still the stored one", async () => {
  const NEWER = "n".repeat(43);
  const local = memoryStorage({ [`sprintplan:pt:${PLAN}`]: TOKEN });
  const connect = async () => { local.m.set(`sprintplan:pt:${PLAN}`, NEWER); return { reason: "not_found" }; };
  await admitToPlan({ planId: PLAN, frag: {}, local, connect, promptName });
  assert.equal(local.m.get(`sprintplan:pt:${PLAN}`), NEWER);
});

test("hadToken is true when a stored token was refused and no link was present, false with no token", async () => {
  const withToken = await admitToPlan({ planId: PLAN, frag: {}, local: memoryStorage({ [`sprintplan:pt:${PLAN}`]: TOKEN }),
    connect: scripted([{ reason: "not_found" }]).connect, promptName });
  assert.deepEqual([withToken.reason, withToken.hadToken], ["not_found", true]);
  const without = await admitToPlan({ planId: PLAN, frag: {}, local: memoryStorage(), connect: scripted([]).connect, promptName });
  assert.deepEqual([without.reason, without.hadToken], ["not_found", false]);
});

test("token is the stored token on a token join and welcome.participantToken on a fresh join", async () => {
  const byToken = await admitToPlan({ planId: PLAN, frag: {}, local: memoryStorage({ [`sprintplan:pt:${PLAN}`]: TOKEN }),
    connect: scripted([WELCOME]).connect, promptName });
  assert.equal(byToken.token, TOKEN);
  const NEW = "w".repeat(43);
  const fresh = await admitToPlan({ planId: PLAN, frag: { teamSecret: T }, local: memoryStorage(),
    connect: scripted([{ welcome: { isFacilitator: false, participantToken: NEW }, store: {} }]).connect, promptName });
  assert.equal(fresh.token, NEW);
});
