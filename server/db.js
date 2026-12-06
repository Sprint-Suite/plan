// @ts-check
/**
 * Durable plan store (better-sqlite3). One validated plan document per row;
 * participants are rows keyed by a hashed token. meta.schema_version drives
 * idempotent, versioned steps.
 */

import { randomBytes } from "node:crypto";
import Database from "better-sqlite3";
import { migratePlan } from "../public/js/plan-io.js";

/** @typedef {import("better-sqlite3").Database} Db */

export class PlanFullError extends Error {
  constructor() {
    super("plan is full");
    this.name = "PlanFullError";
  }
}

/** @param {string} path file path, or ":memory:" */
export function openDb(path) {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  ensureSchema(db);
  return db;
}

/** @param {Db} db */
function ensureSchema(db) {
  db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)");
  const row = /** @type {any} */ (db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get());
  if ((row ? Number(row.value) : 0) >= 2) return;
  db.transaction(() => {
    db.exec(`DROP TABLE IF EXISTS rooms;
      CREATE TABLE plans (
        id TEXT PRIMARY KEY,
        team_secret TEXT NOT NULL,
        facilitator_hash TEXT NOT NULL,
        facilitator_gen INTEGER NOT NULL DEFAULT 1,
        plan_json TEXT NOT NULL,
        version INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        last_edit_at INTEGER NOT NULL
      );
      CREATE TABLE participants (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        facilitator_gen INTEGER,
        joined_at INTEGER NOT NULL
      );
      CREATE INDEX participants_plan ON participants(plan_id);`);
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '2')").run();
  })();
}

/**
 * @param {Db} db
 * @param {{ id: string, teamSecret: string, facilitatorHash: string, doc: any, now: number }} p
 */
export function createPlan(db, { id, teamSecret, facilitatorHash, doc, now }) {
  db.prepare(`INSERT INTO plans (id, team_secret, facilitator_hash, plan_json, version, created_at, last_edit_at)
              VALUES (?, ?, ?, ?, 0, ?, ?)`)
    .run(id, teamSecret, facilitatorHash, JSON.stringify(doc), now, now);
}

/**
 * Access metadata only; never reads or parses the document.
 * @param {Db} db @param {string} id
 * @returns {{ id: string, teamSecret: string, facilitatorHash: string, facilitatorGen: number, lastEditAt: number } | null}
 */
export function loadPlanMeta(db, id) {
  const r = /** @type {any} */ (db.prepare(
    "SELECT id, team_secret, facilitator_hash, facilitator_gen, last_edit_at FROM plans WHERE id = ?").get(id));
  return r ? {
    id: r.id, teamSecret: r.team_secret, facilitatorHash: r.facilitator_hash,
    facilitatorGen: r.facilitator_gen, lastEditAt: r.last_edit_at,
  } : null;
}

/**
 * The document is migrated to the current schema here; the upgraded form is
 * persisted by the next commit. Throws if the stored document cannot be migrated.
 * @param {Db} db @param {string} id
 * @returns {{ id: string, doc: any, version: number, lastEditAt: number } | null}
 */
export function loadPlan(db, id) {
  const r = /** @type {any} */ (db.prepare("SELECT id, plan_json, version, last_edit_at FROM plans WHERE id = ?").get(id));
  if (!r) return null;
  const migrated = migratePlan(JSON.parse(r.plan_json));
  if (!migrated.ok) throw new Error(`plan ${id}: ${migrated.reason}`);
  return { id: r.id, doc: migrated.plan, version: r.version, lastEditAt: r.last_edit_at };
}

/**
 * Durable before the caller acks. A plan that is missing or idle past the
 * cutoff is "gone" and nothing is written. Only a changed document counts as an edit.
 * @param {Db} db @param {string} id @param {any} doc @param {number} version
 * @param {{ now: number, cutoff: number }} clock
 * @returns {"ok" | "gone"}
 */
export function commitPlan(db, id, doc, version, { now, cutoff }) {
  return db.transaction(() => {
    const r = /** @type {any} */ (db.prepare("SELECT plan_json, last_edit_at FROM plans WHERE id = ?").get(id));
    if (!r || r.last_edit_at <= cutoff) return "gone";
    const json = JSON.stringify(doc);
    const editAt = json === r.plan_json ? r.last_edit_at : now;
    db.prepare("UPDATE plans SET plan_json = ?, version = ?, last_edit_at = ? WHERE id = ?").run(json, version, editAt, id);
    return "ok";
  })();
}

/**
 * @param {Db} db
 * @param {{ planId: string, tokenHash: string, name: string, isFacilitator: boolean, now: number, max: number }} p
 * @returns {{ id: string }}
 */
export function addParticipant(db, { planId, tokenHash, name, isFacilitator: fac, now, max }) {
  return db.transaction(() => {
    const plan = /** @type {any} */ (db.prepare("SELECT facilitator_gen FROM plans WHERE id = ?").get(planId));
    const n = /** @type {any} */ (db.prepare("SELECT COUNT(*) AS n FROM participants WHERE plan_id = ?").get(planId)).n;
    if (n >= max) throw new PlanFullError();
    const id = randomBytes(16).toString("base64url");
    db.prepare(`INSERT INTO participants (id, plan_id, token_hash, name, facilitator_gen, joined_at)
                VALUES (?, ?, ?, ?, ?, ?)`).run(id, planId, tokenHash, name, fac ? plan.facilitator_gen : null, now);
    return { id };
  })();
}

/** @param {Db} db @param {string} planId @param {string} tokenHash */
export function findParticipant(db, planId, tokenHash) {
  const r = /** @type {any} */ (db.prepare("SELECT id, name FROM participants WHERE plan_id = ? AND token_hash = ?").get(planId, tokenHash));
  return r ? { id: r.id, name: r.name } : null;
}

/** Facilitator of THIS plan: the participant belongs to it and holds its current generation.
 * @param {Db} db @param {string} participantId @param {string} planId */
export function isFacilitator(db, participantId, planId) {
  const r = /** @type {any} */ (db.prepare(
    `SELECT 1 AS ok FROM participants p JOIN plans pl ON pl.id = p.plan_id
     WHERE p.id = ? AND p.plan_id = ? AND p.facilitator_gen = pl.facilitator_gen`).get(participantId, planId));
  return !!r;
}

/** @param {Db} db @param {string} participantId */
export function promoteToFacilitator(db, participantId) {
  db.prepare(`UPDATE participants SET facilitator_gen =
    (SELECT facilitator_gen FROM plans WHERE id = participants.plan_id) WHERE id = ?`).run(participantId);
}

/** @param {Db} db @param {{ planId: string, participantId: string, teamSecret: string }} p */
export function rotateTeamSecret(db, { planId, participantId, teamSecret }) {
  return db.transaction(() => {
    if (!isFacilitator(db, participantId, planId)) return false;
    db.prepare("UPDATE plans SET team_secret = ? WHERE id = ?").run(teamSecret, planId);
    return true;
  })();
}

/**
 * Removes every participant who is not a current Facilitator and rotates the
 * team secret, in one transaction. Null when the issuer is not a Facilitator.
 * @param {Db} db @param {{ planId: string, participantId: string, teamSecret: string }} p
 * @returns {string[] | null} the removed participant ids
 */
export function endSession(db, { planId, participantId, teamSecret }) {
  return db.transaction(() => {
    if (!isFacilitator(db, participantId, planId)) return null;
    const others = `FROM participants WHERE plan_id = ? AND (facilitator_gen IS NULL OR
      facilitator_gen <> (SELECT facilitator_gen FROM plans WHERE id = ?))`;
    const ids = /** @type {any[]} */ (db.prepare(`SELECT id ${others}`).all(planId, planId)).map((r) => r.id);
    db.prepare(`DELETE ${others}`).run(planId, planId);
    db.prepare("UPDATE plans SET team_secret = ? WHERE id = ?").run(teamSecret, planId);
    return ids;
  })();
}

/** @param {Db} db @param {{ planId: string, participantId: string, facilitatorHash: string }} p */
export function rotateFacilitator(db, { planId, participantId, facilitatorHash }) {
  return db.transaction(() => {
    if (!isFacilitator(db, participantId, planId)) return false;
    db.prepare("UPDATE plans SET facilitator_gen = facilitator_gen + 1, facilitator_hash = ? WHERE id = ?").run(facilitatorHash, planId);
    promoteToFacilitator(db, participantId);
    return true;
  })();
}

/** @param {Db} db @param {string} id */
export function deletePlan(db, id) {
  return db.prepare("DELETE FROM plans WHERE id = ?").run(id).changes > 0;
}

/** @param {Db} db @param {string} id @param {number} cutoff */
export function deleteIfIdle(db, id, cutoff) {
  return db.prepare("DELETE FROM plans WHERE id = ? AND last_edit_at <= ?").run(id, cutoff).changes > 0;
}

/** @param {Db} db @param {number} cutoff @returns {string[]} */
export function listIdlePlanIds(db, cutoff) {
  return /** @type {any[]} */ (db.prepare("SELECT id FROM plans WHERE last_edit_at <= ?").all(cutoff)).map((r) => r.id);
}

/** @param {Db} db */
export function countPlans(db) {
  return /** @type {any} */ (db.prepare("SELECT COUNT(*) AS n FROM plans").get()).n;
}
