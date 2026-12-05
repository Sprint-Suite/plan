// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { createInitialState } from "../public/js/store.js";
import { exportPlan } from "../public/js/plan-io.js";
import { savedBoardFromStorage, savedBoardFromFile, createErrorMessage, enterPlanUrl, fileZoneLabel } from "../public/js/splash.js";

const plan = createInitialState("2026-01-05");

test("reads the old localStorage envelope", () => {
  const raw = JSON.stringify({ savedAt: "2026-01-01T00:00:00Z", plan });
  const r = savedBoardFromStorage(raw);
  assert.equal(r.ok, true);
  assert.deepEqual(r.ok && r.plan, plan);
});

test("rejects a malformed localStorage save", () => {
  assert.deepEqual(savedBoardFromStorage(null), { ok: false });
  assert.deepEqual(savedBoardFromStorage("{not json"), { ok: false });
  assert.deepEqual(savedBoardFromStorage("[1,2]"), { ok: false });
  assert.deepEqual(savedBoardFromStorage(JSON.stringify({ savedAt: "x", plan: { stories: 5 } })), { ok: false });
});

test("reads a downloaded board file", () => {
  const r = savedBoardFromFile(exportPlan(plan, "2026-01-01T00:00:00Z"));
  assert.equal(r.ok, true);
});

test("rejects a foreign JSON file with a reason", () => {
  const r = savedBoardFromFile({ hello: "world" });
  assert.equal(r.ok, false);
  assert.match(r.ok ? "" : r.reason, /sprintplan/);
});

test("maps creation errors to the specified messages", () => {
  assert.equal(createErrorMessage(403, "turnstile_rejected", false), "The security check failed. Please try again.");
  assert.equal(createErrorMessage(429, "rate_limited", false), "Too many plans created from here. Try again later.");
  assert.equal(createErrorMessage(503, "busy", false), "Plan creation is busy. Try again in a minute.");
  assert.match(createErrorMessage(413, "too_large", true), /too large/);
  assert.match(createErrorMessage(400, "invalid_plan", true), /valid board/);
});

const CREATED = { planId: "AbCdEfGhIjKlMnOpQrStUv", teamSecret: "t".repeat(43), facilitatorSecret: "f".repeat(43), participantToken: "p".repeat(43) };

test("after creation the splash always goes to the plan with the Facilitator secret in the fragment", () => {
  const url = `/plan/${CREATED.planId}#f=${CREATED.facilitatorSecret}`;
  const throwing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } };
  assert.equal(enterPlanUrl(CREATED, "Dana", { local: throwing, tab: throwing }), url);
  assert.equal(enterPlanUrl(CREATED, "Dana", { local: null, tab: null }), url);
  const m = new Map();
  const mem = { getItem: (/** @type {string} */ k) => m.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => { m.set(k, v); }, removeItem: (/** @type {string} */ k) => { m.delete(k); } };
  assert.equal(enterPlanUrl(CREATED, "Dana", { local: mem, tab: mem }), url);
  assert.equal(m.get(`sprintplan:pt:${CREATED.planId}`), CREATED.participantToken);
  assert.equal(m.get("sprintplan:name"), "Dana");
  assert.deepEqual(JSON.parse(m.get(`sprintplan:new:${CREATED.planId}`)), { facilitatorSecret: CREATED.facilitatorSecret, teamSecret: CREATED.teamSecret });
});

test("file zone shows 'No file chosen' and no Remove when nothing is chosen", () => {
  assert.deepEqual(fileZoneLabel(null), { text: "No file chosen", canRemove: false });
  assert.deepEqual(fileZoneLabel(""), { text: "No file chosen", canRemove: false });
});

test("file zone shows the chosen file's name with Remove", () => {
  assert.deepEqual(fileZoneLabel("board.json"), { text: "board.json", canRemove: true });
});
