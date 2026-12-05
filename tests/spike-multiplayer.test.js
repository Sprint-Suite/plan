// @ts-check
/**
 * Phase 2 multiplayer spike: the end-to-end two-client proof over a real
 * socket. An op round-trips and broadcasts with a version; a rejected op nacks
 * the SENDER only; and concurrent EDIT_STORY deltas merge over the wire.
 *
 * The exhaustive, deterministic conflict proof (cases 1-6) is in
 * spike-op-loop.test.js; this file proves the transport and broadcast.
 */

import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import { reduce, createInitialState } from "../public/js/store.js";
import { startTestServer, seedPlan, join, teamHello, wait } from "./helpers/plan-harness.js";

/** @type {any} */ let t;
/** @type {any} */ let plan;

before(async () => {
  t = await startTestServer();
  // Seeded with one story S1 for the edit-collision case.
  const doc = reduce(createInitialState("2026-01-05"), {
    type: "ADD_STORY", payload: { id: "S1", title: "orig", summary: "", points: 3, epicId: null },
  });
  plan = seedPlan(t.db, doc);
});

after(() => { t.server.close(); t.db.close(); });

const connect = (/** @type {string} */ name) => join(t.wsUrl, teamHello(plan, name));
const send = (/** @type {any} */ ws, /** @type {any} */ msg) => ws.send(JSON.stringify(msg));
const opFrames = (/** @type {any} */ c) => c.frames.filter((/** @type {any} */ f) => f.type === "op");
const nackFrames = (/** @type {any} */ c) => c.frames.filter((/** @type {any} */ f) => f.type === "nack");

// ---- End-to-end transport + broadcast -------------------------------------

test("an op round-trips and broadcasts to both clients with a version", async () => {
  const A = await connect("A");
  const B = await connect("B");
  const base0 = A.state.version;

  send(A.ws, { type: "op", opId: "o1", op: { type: "ADD_STORY", payload: { id: "S2", title: "new", summary: "", points: 5, epicId: null } }, baseVersion: base0 });
  await wait(120);

  const fa = opFrames(A).find((f) => f.opId === "o1");
  const fb = opFrames(B).find((f) => f.opId === "o1");
  assert.ok(fa && fb, "both clients receive the broadcast");
  assert.equal(fa.version, base0 + 1);
  assert.equal(fb.version, base0 + 1);
  A.ws.close(); B.ws.close();
});

test("a rejected op nacks the SENDER only; other clients are untouched", async () => {
  const A = await connect("A");
  const B = await connect("B");

  // points must be >= 1; 0 fails validatePlan.
  send(A.ws, { type: "op", opId: "bad1", op: { type: "ADD_STORY", payload: { id: "Sx", title: "x", summary: "", points: 0, epicId: null } }, baseVersion: A.state.version });
  await wait(120);

  const na = nackFrames(A).find((f) => f.opId === "bad1");
  assert.ok(na, "sender receives a nack");
  assert.match(na.reason, /points/);
  assert.equal(opFrames(B).some((f) => f.opId === "bad1"), false, "other client sees no broadcast");
  assert.equal(nackFrames(B).length, 0, "other client sees no nack");
  A.ws.close(); B.ws.close();
});

test("case 5 over the wire: concurrent EDIT_STORY to DIFFERENT fields both apply, no nack (MP3 merge)", async () => {
  const A = await connect("A");
  const B = await connect("B");
  const v = A.state.version;

  // Field-delta ops (only the changed field) — the server merges each onto the latest story.
  send(A.ws, { type: "op", opId: "ea", op: { type: "EDIT_STORY", payload: { id: "S1", title: "fromA" } }, baseVersion: v });
  send(B.ws, { type: "op", opId: "eb", op: { type: "EDIT_STORY", payload: { id: "S1", points: 8 } }, baseVersion: v });
  await wait(150);

  // Both edits accepted (each broadcast to all), neither nacked — different fields merge.
  const acceptedIds = new Set(
    [...opFrames(A), ...opFrames(B)].filter((f) => f.opId === "ea" || f.opId === "eb").map((f) => f.opId),
  );
  assert.equal(acceptedIds.size, 2, "both edits accepted");
  assert.equal(nackFrames(A).length + nackFrames(B).length, 0, "no nack — fields merge");

  // The last broadcast carries the merged story: title fromA AND points 8.
  const merged = [...opFrames(A)].reverse().find((f) => f.op.type === "EDIT_STORY");
  assert.equal(merged.op.payload.title, "fromA");
  assert.equal(merged.op.payload.points, 8);
  A.ws.close(); B.ws.close();
});
