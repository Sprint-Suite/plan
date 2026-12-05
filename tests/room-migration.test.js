// @ts-check
/** Stored legacy plans migrate on load, and the upgraded form persists on the next commit. */
import { test } from "node:test";
import assert from "node:assert/strict";

import { openDb, createPlan, loadPlan } from "../server/db.js";
import { applyOp } from "../server/rooms.js";
import { LIMITS } from "../server/limits.js";
import { createInitialState, reduce } from "../public/js/store.js";

/** A valid plan with one backlog story, stamped as an older schema version. */
function legacyPlan(/** @type {number} */ version) {
  const p = reduce(createInitialState("2026-07-06"), {
    type: "ADD_STORY", payload: { id: "s1", title: "Old", summary: "", points: 2, epicId: null },
  });
  return { ...p, meta: { ...p.meta, schemaVersion: version } };
}

test("a stored v2 plan loads as v3, accepts an edit, and persists as v3", () => {
  const db = openDb(":memory:");
  createPlan(db, { id: "legacy", teamSecret: "t", facilitatorHash: "h", doc: legacyPlan(2), now: 1 });
  const room = /** @type {any} */ (loadPlan(db, "legacy"));
  assert.equal(room.doc.meta.schemaVersion, 3);

  const r = applyOp(db, room, { type: "EDIT_STORY", payload: { id: "s1", title: "Renamed" } }, LIMITS, { now: 2, cutoff: 0 });
  assert.equal(r.ok, true);

  const stored = /** @type {any} */ (JSON.parse(/** @type {any} */ (db.prepare("SELECT plan_json FROM plans WHERE id = 'legacy'").get()).plan_json));
  assert.equal(stored.meta.schemaVersion, 3);
  assert.equal(stored.stories.s1.title, "Renamed");
});
