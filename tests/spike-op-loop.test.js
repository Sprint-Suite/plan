// @ts-check
/**
 * Phase 2 multiplayer spike — the conflict/data-loss PROOF at the op-loop level
 * (cases 1-6 of docs/phase2-multiplayer-spike-build-brief.md). These drive ops
 * DIRECTLY through applyOp against a real better-sqlite3 store, in controlled
 * arrival order (the brief's "drive ops directly" option), then RELOAD the
 * persisted row and re-run validatePlan. Because Node serialises ws messages
 * through the same single thread applyOp runs on, controlled arrival order here
 * is faithful to the over-the-wire behaviour — and removes network
 * nondeterminism from the conflict proof. Case 7 (auth/company boundary) and an
 * end-to-end two-client check live in spike-multiplayer.test.js.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rmSync } from "node:fs";

import { reduce, createInitialState } from "../public/js/store.js";
import { validatePlan } from "../public/js/plan-io.js";
import { openDb, createPlan, loadPlan } from "../server/db.js";
import { applyOp } from "../server/rooms.js";
import { LIMITS } from "../server/limits.js";

const CLOCK = { now: 2, cutoff: 0 };

let dbCounter = 0;
/** Fresh on-disk db per test (case 4 needs reopen), auto-cleaned. */
function freshDb() {
  const path = join(tmpdir(), `spike-op-${process.pid}-${dbCounter++}.db`);
  const db = openDb(path);
  return { db, path, cleanup: () => { db.close(); rmSync(path, { force: true }); } };
}

/** Build a starting plan doc by reducing seed actions directly (setup, not under test). */
function seedDoc(actions = []) {
  let doc = createInitialState("2026-01-05");
  for (const a of actions) doc = reduce(doc, a);
  return doc;
}

const addStory = (id, fields = {}) => ({
  type: "ADD_STORY",
  payload: { id, title: id, summary: "", points: 3, epicId: null, ...fields },
});

/** A room seeded into the db at version 0. */
function seedRoom(db, doc) {
  createPlan(db, { id: "acme-q3", teamSecret: "tok", facilitatorHash: "h", doc, now: 1 });
  return loadPlan(db, "acme-q3");
}

test("case 1: same-story concurrent move converges to one placement", () => {
  const { db, cleanup } = freshDb();
  try {
    const room = seedRoom(db, seedDoc([addStory("S1")])); // S1 in backlog
    const v0 = room.version;

    const a = applyOp(db, room, { type: "MOVE_STORY", payload: { storyId: "S1", target: { kind: "sprint", index: 0 }, beforeId: null }, baseVersion: v0 }, LIMITS, CLOCK);
    const b = applyOp(db, room, { type: "MOVE_STORY", payload: { storyId: "S1", target: { kind: "sprint", index: 1 }, beforeId: null }, baseVersion: v0 }, LIMITS, CLOCK);

    assert.equal(a.ok, true);
    assert.equal(b.ok, true);

    const reloaded = loadPlan(db, "acme-q3").doc;
    assert.equal(validatePlan(reloaded).ok, true, "persisted doc must validate");
    // Exactly one placement, the last move wins, never duplicated, never in backlog.
    assert.equal(reloaded.backlog.includes("S1"), false);
    assert.equal(reloaded.sprints[0].placedStoryIds.includes("S1"), false);
    assert.equal(reloaded.sprints[1].placedStoryIds.filter((/** @type {string} */ s) => s === "S1").length, 1);
  } finally { cleanup(); }
});

test("case 2a: dep-add THEN blocker-delete prunes the pair (no dangling dep)", () => {
  const { db, cleanup } = freshDb();
  try {
    const room = seedRoom(db, seedDoc([addStory("S1"), addStory("S2")]));

    const link = applyOp(db, room, { type: "LINK_DEP", payload: { id: "D1", blockerId: "S1", blockedId: "S2" }, baseVersion: room.version }, LIMITS, CLOCK);
    assert.equal(link.ok, true);
    const del = applyOp(db, room, { type: "DELETE_STORY", payload: { id: "S1" }, baseVersion: room.version }, LIMITS, CLOCK);
    assert.equal(del.ok, true);

    const reloaded = loadPlan(db, "acme-q3").doc;
    assert.equal(validatePlan(reloaded).ok, true);
    assert.equal(reloaded.deps.length, 0, "dep referencing deleted story must be pruned");
  } finally { cleanup(); }
});

test("case 2b: blocker-delete THEN dep-add is rejected (validatePlan catches dangling)", () => {
  const { db, cleanup } = freshDb();
  try {
    const room = seedRoom(db, seedDoc([addStory("S1"), addStory("S2")]));

    const del = applyOp(db, room, { type: "DELETE_STORY", payload: { id: "S1" }, baseVersion: room.version }, LIMITS, CLOCK);
    assert.equal(del.ok, true);
    const link = applyOp(db, room, { type: "LINK_DEP", payload: { id: "D1", blockerId: "S1", blockedId: "S2" }, baseVersion: room.version }, LIMITS, CLOCK);
    assert.equal(link.ok, false, "linking to a deleted story must be rejected");
    assert.match(link.reason, /unknown story/);

    const reloaded = loadPlan(db, "acme-q3").doc;
    assert.equal(validatePlan(reloaded).ok, true);
    assert.equal(reloaded.deps.length, 0, "no dangling dep persisted");
  } finally { cleanup(); }
});

test("case 3: concurrent reorder converges to a single order, no loss/dup", () => {
  const { db, cleanup } = freshDb();
  try {
    // Three stories placed in sprint 0 in order A,B,C.
    let doc = seedDoc([addStory("A"), addStory("B"), addStory("C")]);
    for (const id of ["A", "B", "C"]) {
      doc = reduce(doc, { type: "MOVE_STORY", payload: { storyId: id, target: { kind: "sprint", index: 0 }, beforeId: null } });
    }
    const room = seedRoom(db, doc);
    const v0 = room.version;

    // Two concurrent reorders within the sprint.
    applyOp(db, room, { type: "MOVE_STORY", payload: { storyId: "C", target: { kind: "sprint", index: 0 }, beforeId: "A" }, baseVersion: v0 }, LIMITS, CLOCK);
    applyOp(db, room, { type: "MOVE_STORY", payload: { storyId: "B", target: { kind: "sprint", index: 0 }, beforeId: "A" }, baseVersion: v0 }, LIMITS, CLOCK);

    const reloaded = loadPlan(db, "acme-q3").doc;
    assert.equal(validatePlan(reloaded).ok, true);
    const order = reloaded.sprints[0].placedStoryIds;
    assert.deepEqual([...order].sort(), ["A", "B", "C"], "no story lost or duplicated");
    assert.equal(order.length, 3);
  } finally { cleanup(); }
});

test("case 4: crash mid-flight — reopened db reflects exactly the acked ops", () => {
  const { db, path, cleanup } = freshDb();
  try {
    const room = seedRoom(db, seedDoc([addStory("S1")]));
    applyOp(db, room, { type: "MOVE_STORY", payload: { storyId: "S1", target: { kind: "sprint", index: 0 }, beforeId: null }, baseVersion: room.version }, LIMITS, CLOCK);
    const ackedVersion = room.version;
    const ackedDoc = room.doc;
    db.close(); // simulate crash

    const db2 = openDb(path); // restart
    const recovered = loadPlan(db2, "acme-q3");
    assert.equal(recovered.version, ackedVersion, "persisted version == last acked");
    assert.deepEqual(recovered.doc, ackedDoc, "persisted doc == last acked doc");
    assert.equal(validatePlan(recovered.doc).ok, true);
    db2.close();
  } finally { cleanup(); }
});

test("case 5: concurrent EDIT_STORY — different fields MERGE, same field is last-write-wins", () => {
  const { db, cleanup } = freshDb();
  try {
    const room = seedRoom(db, seedDoc([addStory("S1", { title: "orig" })])); // points 3

    // A changes only the title, B changes only the points — partial payloads (deltas),
    // applied in arrival order. The server merges each against the latest story.
    const a = applyOp(db, room, { type: "EDIT_STORY", payload: { id: "S1", title: "fromA" }, baseVersion: room.version }, LIMITS, CLOCK);
    const b = applyOp(db, room, { type: "EDIT_STORY", payload: { id: "S1", points: 8 }, baseVersion: room.version }, LIMITS, CLOCK);
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);

    let reloaded = loadPlan(db, "acme-q3").doc;
    assert.equal(reloaded.stories.S1.title, "fromA", "A's title survives B's points edit (merge)");
    assert.equal(reloaded.stories.S1.points, 8, "B's points survive A's title edit (merge)");
    assert.equal(validatePlan(reloaded).ok, true);

    // Same field from two editors: last write wins, no reject.
    assert.equal(applyOp(db, room, { type: "EDIT_STORY", payload: { id: "S1", title: "x" }, baseVersion: room.version }, LIMITS, CLOCK).ok, true);
    assert.equal(applyOp(db, room, { type: "EDIT_STORY", payload: { id: "S1", title: "y" }, baseVersion: room.version }, LIMITS, CLOCK).ok, true);
    reloaded = loadPlan(db, "acme-q3").doc;
    assert.equal(reloaded.stories.S1.title, "y");
  } finally { cleanup(); }
});

test("case 5b: an EDIT_STORY delta naming a deleted story is rejected — no silent resurrect", () => {
  const { db, cleanup } = freshDb();
  try {
    const room = seedRoom(db, seedDoc([addStory("S1")]));
    assert.equal(applyOp(db, room, { type: "DELETE_STORY", payload: { id: "S1" }, baseVersion: room.version }, LIMITS, CLOCK).ok, true);

    // Merged against a now-absent story, the partial lacks points → validatePlan rejects.
    const late = applyOp(db, room, { type: "EDIT_STORY", payload: { id: "S1", title: "zombie" }, baseVersion: room.version }, LIMITS, CLOCK);
    assert.equal(late.ok, false);
    assert.match(late.reason, /S1/); // the partial story record fails validatePlan

    assert.equal("S1" in loadPlan(db, "acme-q3").doc.stories, false, "deleted story not resurrected");
  } finally { cleanup(); }
});

test("case 6: an op that fails validatePlan is rejected; version & doc unchanged", () => {
  const { db, cleanup } = freshDb();
  try {
    const room = seedRoom(db, seedDoc([addStory("S1")]));
    const before = loadPlan(db, "acme-q3");

    // points must be a positive integer; 0 fails validatePlan.
    const bad = applyOp(db, room, { type: "ADD_STORY", payload: { id: "S2", title: "bad", summary: "", points: 0, epicId: null }, baseVersion: room.version }, LIMITS, CLOCK);
    assert.equal(bad.ok, false);
    assert.match(bad.reason, /points/);

    const after = loadPlan(db, "acme-q3");
    assert.equal(after.version, before.version, "rejected op must not bump version");
    assert.deepEqual(after.doc, before.doc, "rejected op must not mutate the persisted doc");
  } finally { cleanup(); }
});

test("vocabulary guard: an excluded op type is rejected, never applied", () => {
  const { db, cleanup } = freshDb();
  try {
    const room = seedRoom(db, seedDoc([addStory("S1")]));
    for (const type of ["NEW_PLAN", "LOAD_PLAN", "BOGUS"]) {
      const r = applyOp(db, room, { type, payload: {}, baseVersion: room.version }, LIMITS, CLOCK);
      assert.equal(r.ok, false, `${type} must be rejected`);
      assert.match(r.reason, /not allowed/);
    }
    assert.equal(validatePlan(loadPlan(db, "acme-q3").doc).ok, true);
  } finally { cleanup(); }
});

test("settings ops are allowed: each regenerates a valid plan; an out-of-range value is rejected", () => {
  const { db, cleanup } = freshDb();
  try {
    const room = seedRoom(db, seedDoc([addStory("S1")]));
    const ops = [
      ["SET_VELOCITY", 31], ["SET_BUFFER_PCT", 15], ["SET_SPRINT_WEEKS", 3],
      ["SET_DURATION_MONTHS", 2], ["SET_START_DATE", "2026-02-02"],
    ];
    for (const [type, payload] of ops) {
      const r = applyOp(db, room, { type, payload }, LIMITS, CLOCK);
      assert.equal(r.ok, true, `${type} must be applied`);
    }
    const saved = loadPlan(db, "acme-q3").doc;
    assert.deepEqual(saved.settings, { ...saved.settings, velocity: 31, bufferPct: 15, sprintWeeks: 3, durationMonths: 2, startDate: "2026-02-02" });
    assert.equal(validatePlan(saved).ok, true);
    const bad = applyOp(db, room, { type: "SET_VELOCITY", payload: 0 }, LIMITS, CLOCK);
    assert.equal(bad.ok, false);
    assert.match(bad.reason, /velocity/);
  } finally { cleanup(); }
});

test("hostile settings payloads are refused before sprints are regenerated", () => {
  const { db, cleanup } = freshDb();
  try {
    const room = seedRoom(db, seedDoc([addStory("S1")]));
    const before = { version: room.version, doc: JSON.stringify(room.doc) };
    const hostile = [
      ["SET_SPRINT_WEEKS", 1e-7], ["SET_SPRINT_WEEKS", 0.00001], ["SET_SPRINT_WEEKS", "1"],
      ["SET_DURATION_MONTHS", 1e9], ["SET_DURATION_MONTHS", 1.5], ["SET_DURATION_MONTHS", null],
      ["SET_VELOCITY", Infinity], ["SET_BUFFER_PCT", -1], ["SET_START_DATE", "not-a-date"],
    ];
    const started = performance.now();
    for (const [type, payload] of hostile) {
      const r = applyOp(db, room, { type, payload }, LIMITS, CLOCK);
      assert.equal(r.ok, false, `${type} ${String(payload)} must be refused`);
    }
    assert.ok(performance.now() - started < 500, "refusals must not regenerate sprints");
    assert.equal(room.version, before.version);
    assert.equal(JSON.stringify(room.doc), before.doc);
  } finally { cleanup(); }
});

// phase2-build4 #10: SET_PLAN_TITLE is allow-listed so the room name (= plan
// title) can be edited and broadcast live. The first op-loop vocabulary addition
// in the Phase 2 arc (a deliberate, director-ruled trade for an editable room name).
test("SET_PLAN_TITLE is allowed: it updates the room name and the doc stays valid", () => {
  const { db, cleanup } = freshDb();
  try {
    const room = seedRoom(db, seedDoc([addStory("S1")]));
    const r = applyOp(db, room, { type: "SET_PLAN_TITLE", payload: "Q3 Planning Room", baseVersion: room.version }, LIMITS, CLOCK);
    assert.equal(r.ok, true);
    const reloaded = loadPlan(db, "acme-q3").doc;
    assert.equal(reloaded.meta.title, "Q3 Planning Room");
    assert.equal(validatePlan(reloaded).ok, true);
  } finally { cleanup(); }
});

// phase2-build6: SET_STORY_STRETCH is allow-listed (the set is now 11 ops). It is
// a whole-payload server-DATA op — applied via the existing reducer + validatePlan,
// committed, and broadcast — that records stretch intent without touching capacity.
test("SET_STORY_STRETCH is allowed: it sets the flag, the doc stays valid, the version bumps", () => {
  const { db, cleanup } = freshDb();
  try {
    const room = seedRoom(db, seedDoc([addStory("S1")]));
    const v0 = room.version;
    const r = applyOp(db, room, { type: "SET_STORY_STRETCH", payload: { id: "S1", stretch: true }, baseVersion: v0 }, LIMITS, CLOCK);
    assert.equal(r.ok, true);
    assert.equal(r.version, v0 + 1, "the op committed and bumped the version");
    const reloaded = loadPlan(db, "acme-q3").doc;
    assert.equal(reloaded.stories.S1.stretch, true);
    assert.equal(validatePlan(reloaded).ok, true);
  } finally { cleanup(); }
});
