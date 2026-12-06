// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  planIdFromPath, readAndStripFragment, buildHello,
  loadToken, saveToken, clearTokenIf, loadName, saveName, takeNewPlanSecrets,
  safeStorage, pendingSecrets, clearPendingSecrets,
} from "../public/js/session.js";

const PLAN = "AbCdEfGhIjKlMnOpQrStUv";
const T = "t".repeat(43);
const F = "f".repeat(43);

/** A location/history pair: replaceState rewrites the location as a browser would. */
function fakeLocation(path, hash) {
  const loc = { pathname: path, search: "", hash, get href() { return `http://x${this.pathname}${this.search}${this.hash}`; } };
  const calls = /** @type {string[]} */ ([]);
  const hist = { state: null, replaceState(_s, _t, url) { calls.push(url); loc.hash = ""; } };
  return { loc, hist, calls };
}

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}

test("strips the fragment and reads t and f", () => {
  const { loc, hist, calls } = fakeLocation(`/plan/${PLAN}`, `#t=${T}&f=${F}`);
  assert.deepEqual(readAndStripFragment(loc, hist), { teamSecret: T, facilitatorSecret: F });
  assert.deepEqual(calls, [`/plan/${PLAN}`]);
  assert.equal(loc.hash, "");
  assert.deepEqual(readAndStripFragment(fakeLocation("/", `#f=${F}`).loc, hist), { facilitatorSecret: F });
  assert.deepEqual(readAndStripFragment(fakeLocation("/", "").loc, hist), {});
});

test("a truncated secret is malformed", () => {
  const { loc, hist, calls } = fakeLocation(`/plan/${PLAN}`, `#t=${T.slice(1)}`);
  assert.deepEqual(readAndStripFragment(loc, hist), { malformed: true });
  assert.equal(calls.length, 1, "the fragment is stripped even when malformed");
  assert.deepEqual(readAndStripFragment(fakeLocation("/", "#x=1").loc, hist), { malformed: true });
});

test("planIdFromPath rejects other paths", () => {
  assert.equal(planIdFromPath(`/plan/${PLAN}`), PLAN);
  for (const p of ["/", `/plan/${PLAN}x`, `/plan/${PLAN.slice(1)}`, `/plans/${PLAN}`, `/plan/${PLAN}/extra`, `/x/plan/${PLAN}`]) {
    assert.equal(planIdFromPath(p), null, p);
  }
});

test("token round-trips per plan", () => {
  const store = memoryStorage();
  saveToken(store, PLAN, T);
  assert.equal(loadToken(store, PLAN), T);
  assert.equal(loadToken(store, "other-plan-id-aaaaaaaa"), null);
  clearTokenIf(store, PLAN, T);
  assert.equal(loadToken(store, PLAN), null);
  saveName(store, "Ann");
  assert.equal(loadName(store), "Ann");
});

test("a stored token is sent without the team secret; a facilitator secret rides along", () => {
  const frag = { teamSecret: T, facilitatorSecret: F };
  assert.deepEqual(buildHello({ planId: PLAN, token: "p".repeat(43), frag, name: "Ann" }),
    { type: "hello", planId: PLAN, participantToken: "p".repeat(43), facilitatorSecret: F });
  assert.deepEqual(buildHello({ planId: PLAN, token: null, frag, name: "Ann" }),
    { type: "hello", planId: PLAN, name: "Ann", teamSecret: T, facilitatorSecret: F });
});

test("takeNewPlanSecrets returns the secrets once and removes them", () => {
  const data = new Map([[`sprintplan:new:${PLAN}`, JSON.stringify({ facilitatorSecret: F, teamSecret: T })]]);
  const store = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
  assert.deepEqual(takeNewPlanSecrets(store, PLAN), { facilitatorSecret: F, teamSecret: T });
  assert.equal(takeNewPlanSecrets(store, PLAN), null);
});

test("takeNewPlanSecrets rejects malformed secrets and still removes the key", () => {
  const key = `sprintplan:new:${PLAN}`;
  const data = new Map([[key, JSON.stringify({ facilitatorSecret: "short", teamSecret: T })]]);
  const store = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
  assert.equal(takeNewPlanSecrets(store, PLAN), null);
  assert.equal(data.has(key), false);
});

test("safeStorage returns the storage, or null when reading the property throws", () => {
  const store = memoryStorage();
  assert.equal(safeStorage(() => /** @type {any} */ (store)), store);
  assert.equal(safeStorage(() => { throw new DOMException("blocked", "SecurityError"); }), null);
});

test("every storage helper is a no-op on null or throwing storage", () => {
  const throwing = { getItem() { throw new Error("x"); }, setItem() { throw new Error("x"); }, removeItem() { throw new Error("x"); } };
  for (const store of [null, throwing]) {
    assert.equal(loadToken(store, PLAN), null);
    assert.equal(loadName(store), null);
    saveToken(store, PLAN, T);
    saveName(store, "Ann");
    clearTokenIf(store, PLAN, T);
    clearPendingSecrets(store, PLAN);
    assert.deepEqual(pendingSecrets(store, PLAN, {}), {});
    assert.deepEqual(pendingSecrets(store, PLAN, { facilitatorSecret: F }), { facilitatorSecret: F });
    assert.equal(takeNewPlanSecrets(store, PLAN), null);
  }
});

test("pending secrets survive a reload until cleared, per plan", () => {
  const tab = memoryStorage();
  assert.deepEqual(pendingSecrets(tab, PLAN, { teamSecret: T }), { teamSecret: T });
  assert.deepEqual(pendingSecrets(tab, PLAN, {}), { teamSecret: T }, "a reload without the fragment reads the kept copy");
  assert.equal(tab.getItem(`sprintplan:pending:${PLAN}`) !== null, true);
  assert.deepEqual(pendingSecrets(tab, "ZZZZZZZZZZZZZZZZZZZZZZ", {}), {}, "another plan's copy is not used");
  assert.deepEqual(pendingSecrets(tab, PLAN, { facilitatorSecret: F }), { facilitatorSecret: F }, "a fresh fragment replaces it");
  assert.deepEqual(pendingSecrets(tab, PLAN, {}), { facilitatorSecret: F });
  clearPendingSecrets(tab, PLAN);
  assert.deepEqual(pendingSecrets(tab, PLAN, {}), {});
});

test("a malformed kept copy is ignored", () => {
  const tab = memoryStorage();
  tab.setItem(`sprintplan:pending:${PLAN}`, JSON.stringify({ teamSecret: "short" }));
  assert.deepEqual(pendingSecrets(tab, PLAN, {}), {});
  tab.setItem(`sprintplan:pending:${PLAN}`, "{nope");
  assert.deepEqual(pendingSecrets(tab, PLAN, {}), {});
});

test("clearTokenIf removes a matching token and keeps a different one", () => {
  const store = memoryStorage();
  saveToken(store, PLAN, T);
  clearTokenIf(store, PLAN, "x".repeat(43));
  assert.equal(loadToken(store, PLAN), T);
  clearTokenIf(store, PLAN, T);
  assert.equal(loadToken(store, PLAN), null);
  clearTokenIf(null, PLAN, T);
});
