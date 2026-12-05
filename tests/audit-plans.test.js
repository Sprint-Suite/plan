// @ts-check
/**
 * bin/audit-plans.mjs: read-only pre-deploy audit of stored plans against the
 * current document contract. Exit 0 only when every plan loads cleanly.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openDb, createPlan } from "../server/db.js";
import { createInitialState, reduce } from "../public/js/store.js";

function withStory() {
  return reduce(createInitialState("2026-07-06"), {
    type: "ADD_STORY", payload: { id: "s1", title: "Secret title", summary: "", points: 2, epicId: null },
  });
}

/** @param {(db: any) => void} seed */
function audit(seed) {
  const dir = mkdtempSync(join(tmpdir(), "audit-plans-"));
  const path = join(dir, "plans.db");
  const db = openDb(path);
  seed(db);
  db.close();
  const run = spawnSync(process.execPath, ["bin/audit-plans.mjs", path], { encoding: "utf8" });
  rmSync(dir, { recursive: true, force: true });
  return run;
}

const seedPlan = (/** @type {any} */ db, /** @type {string} */ id, /** @type {any} */ doc) =>
  createPlan(db, { id, teamSecret: "t", facilitatorHash: "h", doc, now: 1 });

test("classifies current, migratable and invalid plans; exits 1 when any is invalid", () => {
  const run = audit((db) => {
    seedPlan(db, "plan-current", withStory());
    seedPlan(db, "plan-legacy", { ...withStory(), meta: { title: null, schemaVersion: 2 } });
    seedPlan(db, "plan-orphan", { ...withStory(), backlog: [] });
  });
  assert.equal(run.status, 1);
  assert.match(run.stdout, /plan-current\s+valid/);
  assert.match(run.stdout, /plan-legacy\s+migrates/);
  assert.match(run.stdout, /plan-orphan\s+INVALID: a story is not placed on the board/);
  assert.doesNotMatch(run.stdout, /Secret title/, "never prints document content");
});

test("exits 0 when every plan is valid or migratable", () => {
  const run = audit((db) => {
    seedPlan(db, "plan-current", withStory());
    seedPlan(db, "plan-legacy", { ...withStory(), meta: { title: null, schemaVersion: 2 } });
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});

test("exits 1 on a missing database rather than creating one", () => {
  const run = spawnSync(process.execPath, ["bin/audit-plans.mjs", "/nonexistent/plans.db"], { encoding: "utf8" });
  assert.notEqual(run.status, 0);
});
