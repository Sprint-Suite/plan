// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { newSecret, newPlanId, hashSecret, matchesHash } from "../server/secrets.js";
import {
  openDb, createPlan, loadPlanMeta, loadPlan, commitPlan, addParticipant, deletePlan, deleteIfIdle,
  isFacilitator, rotateFacilitator, rotateTeamSecret, PlanFullError, endSession, findParticipant,
} from "../server/db.js";
import { createInitialState } from "../public/js/store.js";

const doc = () => createInitialState("2026-01-05");
const clock = (now, cutoff = 0) => ({ now, cutoff });

function seeded(now = 1000) {
  const db = openDb(":memory:");
  createPlan(db, { id: "p1", teamSecret: "team", facilitatorHash: hashSecret("fac"), doc: doc(), now });
  return db;
}
const join = (db, tok, fac = false) =>
  addParticipant(db, { planId: "p1", tokenHash: hashSecret(tok), name: tok, isFacilitator: fac, now: 1, max: 10 }).id;

test("secrets have the documented shapes", () => {
  assert.match(newSecret(), /^[A-Za-z0-9_-]{43}$/);
  assert.match(newPlanId(), /^[A-Za-z0-9_-]{22}$/);
  const s = newSecret();
  assert.equal(matchesHash(s, hashSecret(s)), true);
  assert.equal(matchesHash(42, hashSecret(s)), false);
  assert.equal(matchesHash("other", hashSecret(s)), false);
});

test("createPlan stores the team secret plaintext and only the facilitator hash", () => {
  const meta = loadPlanMeta(seeded(), "p1");
  assert.equal(meta?.teamSecret, "team");
  assert.notEqual(meta?.facilitatorHash, "fac");
  assert.equal(meta?.facilitatorHash, hashSecret("fac"));
});

test("an identical commit does not move last_edit_at", () => {
  const db = seeded(1000);
  assert.equal(commitPlan(db, "p1", doc(), 1, clock(2000)), "ok");
  assert.equal(loadPlan(db, "p1")?.lastEditAt, 1000);
  assert.equal(commitPlan(db, "p1", { ...doc(), meta: { ...doc().meta, title: "New" } }, 2, clock(3000)), "ok");
  assert.equal(loadPlan(db, "p1")?.lastEditAt, 3000);
});

test("a commit at or past the cutoff is gone and writes nothing", () => {
  const db = seeded(1000);
  assert.equal(commitPlan(db, "p1", { ...doc(), meta: { ...doc().meta, title: "X" } }, 1, clock(2000, 1000)), "gone");
  assert.equal(loadPlan(db, "p1")?.version, 0);
});

test("a commit on a deleted plan is gone", () => {
  const db = seeded();
  deletePlan(db, "p1");
  assert.equal(commitPlan(db, "p1", doc(), 1, clock(2000)), "gone");
});

test("deleteIfIdle keeps a plan edited after the cutoff", () => {
  const db = seeded(1000);
  assert.equal(deleteIfIdle(db, "p1", 999), false);
  assert.ok(loadPlanMeta(db, "p1"));
  assert.equal(deleteIfIdle(db, "p1", 1000), true);
});

test("deleting a plan deletes its participants", () => {
  const db = seeded();
  join(db, "a");
  deletePlan(db, "p1");
  assert.equal(/** @type {any} */ (db.prepare("SELECT COUNT(*) AS n FROM participants").get()).n, 0);
});

test("addParticipant refuses past max", () => {
  const db = seeded();
  const add = (/** @type {string} */ t) => addParticipant(db, { planId: "p1", tokenHash: hashSecret(t), name: t, isFacilitator: false, now: 1, max: 2 });
  add("a"); add("b");
  assert.throws(() => add("c"), PlanFullError);
});

test("rotateFacilitator: the second of two racing rotations is refused", () => {
  const db = seeded();
  const a = join(db, "a", true);
  const b = join(db, "b", true);
  assert.equal(rotateFacilitator(db, { planId: "p1", participantId: a, facilitatorHash: hashSecret("n1") }), true);
  assert.equal(rotateFacilitator(db, { planId: "p1", participantId: b, facilitatorHash: hashSecret("n2") }), false);
  assert.equal(isFacilitator(db, b, "p1"), false);
  assert.equal(isFacilitator(db, a, "p1"), true);
  assert.equal(loadPlanMeta(db, "p1")?.facilitatorHash, hashSecret("n1"));
});

test("rotateTeamSecret refuses a non-facilitator", () => {
  const db = seeded();
  const m = join(db, "m");
  assert.equal(rotateTeamSecret(db, { planId: "p1", participantId: m, teamSecret: "new" }), false);
  assert.equal(loadPlanMeta(db, "p1")?.teamSecret, "team");
  const f = join(db, "f", true);
  assert.equal(rotateTeamSecret(db, { planId: "p1", participantId: f, teamSecret: "new" }), true);
  assert.equal(loadPlanMeta(db, "p1")?.teamSecret, "new");
});

test("loadPlanMeta returns null for a missing plan", () => {
  assert.equal(loadPlanMeta(seeded(), "nope"), null);
});

test("a facilitator of one plan cannot rotate another plan's secrets", () => {
  const db = seeded();
  createPlan(db, { id: "p2", teamSecret: "team2", facilitatorHash: hashSecret("fac2"), doc: doc(), now: 1000 });
  const fx = join(db, "fx", true);
  assert.equal(rotateTeamSecret(db, { planId: "p2", participantId: fx, teamSecret: "evil" }), false);
  assert.equal(rotateFacilitator(db, { planId: "p2", participantId: fx, facilitatorHash: hashSecret("evil") }), false);
  const meta = loadPlanMeta(db, "p2");
  assert.equal(meta?.teamSecret, "team2");
  assert.equal(meta?.facilitatorHash, hashSecret("fac2"));
  assert.equal(meta?.facilitatorGen, 1);
});

/** F1 and F2 hold the current generation; D was demoted by F1's rotation; M never was a Facilitator. */
function endSessionCast() {
  const db = seeded();
  const f1 = join(db, "f1", true);
  const d = join(db, "d", true);
  rotateFacilitator(db, { planId: "p1", participantId: f1, facilitatorHash: hashSecret("fac2") });
  const f2 = join(db, "f2", true);
  const m = join(db, "m");
  return { db, f1, f2, d, m };
}

test("endSession deletes every non-Facilitator row, keeps every current Facilitator, and rotates the team secret", () => {
  const { db, f1, f2, d, m } = endSessionCast();
  const removed = endSession(db, { planId: "p1", participantId: f1, teamSecret: "new" });
  assert.deepEqual(new Set(removed), new Set([d, m]));
  assert.equal(isFacilitator(db, f1, "p1"), true);
  assert.equal(isFacilitator(db, f2, "p1"), true);
  assert.equal(findParticipant(db, "p1", hashSecret("m")), null);
  assert.equal(findParticipant(db, "p1", hashSecret("d")), null);
  assert.equal(loadPlanMeta(db, "p1")?.teamSecret, "new");
});

test("endSession by a non-Facilitator returns null and changes nothing", () => {
  const { db, d, m } = endSessionCast();
  for (const pid of [m, d]) assert.equal(endSession(db, { planId: "p1", participantId: pid, teamSecret: "new" }), null);
  assert.equal(/** @type {any} */ (db.prepare("SELECT COUNT(*) AS n FROM participants").get()).n, 4);
  assert.equal(loadPlanMeta(db, "p1")?.teamSecret, "team");
});

test("endSession only touches its own plan", () => {
  const { db, f1 } = endSessionCast();
  createPlan(db, { id: "p2", teamSecret: "t2", facilitatorHash: hashSecret("x"), doc: doc(), now: 1 });
  addParticipant(db, { planId: "p2", tokenHash: hashSecret("other"), name: "o", isFacilitator: false, now: 1, max: 10 });
  endSession(db, { planId: "p1", participantId: f1, teamSecret: "new" });
  assert.ok(findParticipant(db, "p2", hashSecret("other")));
  assert.equal(loadPlanMeta(db, "p2")?.teamSecret, "t2");
  assert.equal(endSession(db, { planId: "p2", participantId: f1, teamSecret: "evil" }), null);
});

test("endSession leaves the plan document and last_edit_at untouched", () => {
  const { db, f1 } = endSessionCast();
  const before = /** @type {any} */ (db.prepare("SELECT plan_json, version, last_edit_at FROM plans WHERE id = 'p1'").get());
  endSession(db, { planId: "p1", participantId: f1, teamSecret: "new" });
  assert.deepEqual(db.prepare("SELECT plan_json, version, last_edit_at FROM plans WHERE id = 'p1'").get(), before);
});
