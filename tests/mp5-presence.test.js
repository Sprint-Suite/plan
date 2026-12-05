// @ts-check
/**
 * Productionise slice 5 — presence. The server broadcasts the room's participant
 * list on join/leave; the real sync-client routes it to onPresence. Driven with
 * two real clients over a socket against a seeded plan.
 */

import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import { startTestServer, seedPlan, helloTransport, teamHello, until } from "./helpers/plan-harness.js";
import { createRoomStore } from "../public/js/sync-client.js";

let db, server, wsUrl, plan;

before(async () => {
  ({ db, server, wsUrl } = await startTestServer());
  plan = seedPlan(db);
});
after(() => { server.close(); db.close(); });

async function connectStore(label) {
  const ref = { presence: [] };
  ref.store = createRoomStore({
    transport: helloTransport(wsUrl, teamHello(plan, label)),
    name: label,
    onPresence: (p) => { ref.presence = p; },
  });
  await until(() => ref.store.getState().settings.startDate === "2026-01-05");
  return ref;
}

test("presence lists participants on join and updates on leave", async () => {
  const A = await connectStore("Ann");
  await until(() => A.presence.length === 1);
  assert.equal(A.presence[0].name, "Ann");
  assert.ok(A.presence[0].id, "participant has a stable id");

  const B = await connectStore("Bob");
  // Both clients see two participants.
  await until(() => A.presence.length === 2 && B.presence.length === 2);
  assert.deepEqual(A.presence.map((p) => p.name).sort(), ["Ann", "Bob"]);

  // B leaves → A's presence drops back to one.
  B.store.close();
  await until(() => A.presence.length === 1);
  assert.equal(A.presence[0].name, "Ann");

  A.store.close();
});
