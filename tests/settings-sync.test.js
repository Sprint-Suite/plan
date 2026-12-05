// @ts-check
/** Settings edits in a shared plan: two room stores over a real socket converge. */

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";

import { startTestServer, seedPlan, teamHello, until, TEST_ORIGIN } from "./helpers/plan-harness.js";
import { createRoomStore } from "../public/js/sync-client.js";
import { setVelocity, setStartDate } from "../public/js/actions.js";
import { validatePlan } from "../public/js/plan-io.js";

const cleanups = /** @type {Array<() => void>} */ ([]);
afterEach(() => { for (const c of cleanups.splice(0)) c(); });

/** @param {string} wsUrl @returns {import("../public/js/sync-client.js").Transport} */
function transport(wsUrl) {
  const ws = new WebSocket(wsUrl, { origin: TEST_ORIGIN });
  ws.on("error", () => {});
  cleanups.unshift(() => ws.terminate());
  return {
    send: (m) => ws.send(JSON.stringify(m)),
    onMessage: (cb) => ws.on("message", (d) => cb(JSON.parse(d.toString()))),
    onOpen: (cb) => ws.on("open", cb),
    onClose: (cb) => ws.on("close", cb),
    close: () => ws.close(),
  };
}

/** @param {string} wsUrl @param {any} plan @param {string} name */
async function connect(wsUrl, plan, name) {
  const nacks = /** @type {string[]} */ ([]);
  const store = createRoomStore({ transport: transport(wsUrl), hello: { type: "hello", ...teamHello(plan, name) }, onNack: (r) => nacks.push(r) });
  await until(() => store.getState().settings.startDate === "2026-01-05");
  return { store, nacks };
}

test("a velocity change and a start-date change converge on both clients, with no nack", async () => {
  const t = await startTestServer();
  cleanups.push(() => { t.server.close(); t.db.close(); });
  const plan = seedPlan(t.db);
  const A = await connect(t.wsUrl, plan, "Ann");
  const B = await connect(t.wsUrl, plan, "Bob");

  A.store.dispatch(setVelocity(37));
  await until(() => B.store.getState().settings.velocity === 37 && A.store.getState().settings.velocity === 37);

  B.store.dispatch(setStartDate("2026-03-02"));
  await until(() => A.store.getState().settings.startDate === "2026-03-02" && B.store.getState().settings.startDate === "2026-03-02");

  assert.deepEqual(A.store.getState(), B.store.getState());
  assert.equal(A.store.getState().sprints[0].startDate, "2026-03-02");
  assert.equal(validatePlan(A.store.getState()).ok, true);
  assert.deepEqual([...A.nacks, ...B.nacks], []);
});
