// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { createInitialState } from "../public/js/store.js";
import { exportPlan } from "../public/js/plan-io.js";
import { savedBoardFromStorage, savedBoardFromFile, createErrorMessage } from "../public/js/splash.js";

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
