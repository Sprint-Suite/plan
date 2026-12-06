// @ts-check
/**
 * The room store, driven through a fake transport. Server-authoritative and
 * pessimistic: a dispatch sends an op; the store changes only on a broadcast.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { reduce, createInitialState } from "../public/js/store.js";
import { createRoomStore } from "../public/js/sync-client.js";

/** A transport double: records sent frames, lets the test push server frames in. */
function fakeTransport() {
  let onMessage = () => {};
  return {
    sent: /** @type {any[]} */ ([]),
    send(msg) { this.sent.push(msg); },
    onMessage(cb) { onMessage = cb; },
    onOpen(cb) { this.openCb = cb; },
    onClose(cb) { this.closeCb = cb; },
    close() {},
    open() { this.openCb?.(); },
    receive(msg) { onMessage(msg); },
    drop() { this.closeCb?.(); },
  };
}

const HELLO = { type: "hello", planId: "AbCdEfGhIjKlMnOpQrStUv", participantToken: "p".repeat(43) };

/** A store whose socket has opened and been welcomed; the hello is cleared from `sent`. */
function joined(opts = {}) {
  const t = fakeTransport();
  const store = createRoomStore({ transport: t, hello: HELLO, ...opts });
  t.open();
  t.receive({ type: "welcome", participantId: "P1", isFacilitator: false });
  t.sent.length = 0;
  return { t, store };
}

const addStory = (id) => ({ type: "ADD_STORY", payload: { id, title: id, summary: "", points: 3, epicId: null } });

/** A known authoritative doc with one story S1, at a chosen version. */
function stateFrame(version) {
  const doc = reduce(createInitialState("2026-01-05"), addStory("S1"));
  return { type: "state", doc, version };
}

test("provides the Store interface the views use: getState / dispatch / subscribe", () => {
  const { store } = joined();
  assert.equal(typeof store.getState, "function");
  assert.equal(typeof store.dispatch, "function");
  assert.equal(typeof store.subscribe, "function");
  const off = store.subscribe(() => {});
  assert.equal(typeof off, "function", "subscribe returns an unsubscribe fn");
});

test("a 'state' frame sets the doc + version and notifies", () => {
  const { t, store } = joined();
  let notified = null;
  store.subscribe((s) => { notified = s; });

  t.receive(stateFrame(5));

  assert.ok("S1" in store.getState().stories);
  assert.equal(notified, store.getState());
});

test("dispatch SENDS one op with the current baseVersion and does NOT change local state (pessimistic)", () => {
  const { t, store } = joined();
  t.receive(stateFrame(5));
  const before = store.getState();

  store.dispatch(addStory("S2"));

  assert.equal(t.sent.length, 1);
  const op = t.sent[0];
  assert.equal(op.type, "op");
  assert.equal(op.op.type, "ADD_STORY");
  assert.equal(op.op.payload.id, "S2");
  assert.equal(op.baseVersion, 5);
  assert.ok(typeof op.opId === "string" && op.opId.length > 0, "carries a correlation opId");
  // pessimistic: local state untouched until the broadcast comes back
  assert.equal(store.getState(), before);
  assert.equal("S2" in store.getState().stories, false);
});

test("an 'op' broadcast reduces the doc, adopts the version, and notifies", () => {
  const { t, store } = joined();
  t.receive(stateFrame(5));
  let notifyCount = 0;
  store.subscribe(() => { notifyCount++; });

  t.receive({ type: "op", op: addStory("S2"), version: 6 });

  assert.ok("S2" in store.getState().stories, "broadcast op applied");
  assert.equal(notifyCount, 1);
  // the adopted version is used as the next op's baseVersion
  store.dispatch(addStory("S3"));
  assert.equal(t.sent.at(-1).baseVersion, 6);
});

test("a 'nack' frame calls onNack and changes neither doc nor version", () => {
  let nackReason = null;
  const { t, store } = joined({ onNack: (r) => { nackReason = r; } });
  t.receive(stateFrame(5));
  const before = store.getState();

  t.receive({ type: "nack", opId: "x", reason: "stale: room at version 6" });

  assert.equal(nackReason, "stale: room at version 6");
  assert.equal(store.getState(), before, "doc unchanged on nack");
  store.dispatch(addStory("S2"));
  assert.equal(t.sent.at(-1).baseVersion, 5, "version unchanged on nack");
});

test("EDIT_STORY dispatch sends ONLY the changed fields as a delta", () => {
  const { t, store } = joined();
  t.receive(stateFrame(5)); // S1 = { title:"S1", summary:"", points:3, epicId:null }

  // The editor submits the whole story; only points actually changed.
  store.dispatch({ type: "EDIT_STORY", payload: { id: "S1", title: "S1", summary: "", points: 9, epicId: null } });

  const sent = t.sent.at(-1);
  assert.equal(sent.op.type, "EDIT_STORY");
  assert.deepEqual(sent.op.payload, { id: "S1", points: 9 }, "id + only the changed field");
});

test("EDIT_STORY delta carries every changed field and omits unchanged ones", () => {
  const { t, store } = joined();
  t.receive(stateFrame(5));

  store.dispatch({ type: "EDIT_STORY", payload: { id: "S1", title: "new", summary: "added", points: 3, epicId: null } });

  // title + summary changed; points + epicId unchanged → omitted.
  assert.deepEqual(t.sent.at(-1).op.payload, { id: "S1", title: "new", summary: "added" });
});

test("a 'presence' frame invokes onPresence and does not touch plan state/version", () => {
  let presence = null;
  const { t, store } = joined({ onPresence: (p) => { presence = p; } });
  t.receive(stateFrame(5));
  const before = store.getState();

  const list = [{ id: "p1", name: "Ann", colour: "#111" }, { id: "p2", name: "Bo", colour: "#222" }];
  t.receive({ type: "presence", participants: list });

  assert.deepEqual(presence, list);
  assert.equal(store.getState(), before, "plan state unchanged by presence");
  store.dispatch(addStory("S2"));
  assert.equal(t.sent.at(-1).baseVersion, 5, "version unchanged by presence");
});

test("a dropped connection fires onDisconnect once and silences every send", () => {
  let disconnects = 0;
  const { t, store } = joined({ onDisconnect: () => { disconnects++; } });
  t.receive(stateFrame(1));
  t.drop();
  store.dispatch(addStory("S2"));
  store.sendCursor(0.5, 0.5);
  store.clearCursor();
  assert.equal(disconnects, 1);
  assert.deepEqual(t.sent, []);
});

test("sends hello first and routes welcome, refused, closed, role and teamLink to their callbacks", () => {
  const t = fakeTransport();
  const seen = /** @type {any[]} */ ([]);
  const rec = (kind) => (v) => seen.push([kind, v]);
  createRoomStore({
    transport: t, hello: HELLO,
    onWelcome: rec("welcome"), onRefused: rec("refused"), onClosed: () => seen.push(["closed"]),
    onRole: rec("role"), onTeamLink: rec("teamLink"),
  });
  assert.deepEqual(t.sent, [], "nothing is sent before the socket opens");
  t.open();
  assert.deepEqual(t.sent, [HELLO]);
  const welcome = { type: "welcome", participantId: "P1", isFacilitator: true, teamLink: "/plan/x#t=y" };
  t.receive(welcome);
  t.receive({ type: "teamLink", link: "/plan/x#t=z" });
  t.receive({ type: "role", isFacilitator: false });
  t.receive({ type: "refused", reason: "full" });
  t.receive({ type: "closed" });
  assert.deepEqual(seen, [
    ["welcome", welcome], ["teamLink", "/plan/x#t=z"], ["role", false], ["refused", "full"], ["closed"],
  ]);
});

test("a role:true frame grants the role and hands over its team link", () => {
  const t = fakeTransport();
  const seen = /** @type {any[]} */ ([]);
  createRoomStore({ transport: t, hello: HELLO, onRole: (v) => seen.push(["role", v]), onTeamLink: (v) => seen.push(["teamLink", v]) });
  t.open();
  t.receive({ type: "welcome", participantId: "P1", isFacilitator: false });
  t.receive({ type: "role", isFacilitator: true, teamLink: "/plan/x#t=y" });
  assert.deepEqual(seen, [["role", true], ["teamLink", "/plan/x#t=y"]]);
});

test("a refused hello does not report a lost connection", () => {
  const t = fakeTransport();
  let disconnects = 0;
  createRoomStore({ transport: t, hello: HELLO, onDisconnect: () => { disconnects++; } });
  t.open();
  t.receive({ type: "refused", reason: "not_found" });
  t.drop();
  assert.equal(disconnects, 0);
});

test("dispatch after closed sends nothing", () => {
  let disconnects = 0;
  const { t, store } = joined({ onDisconnect: () => { disconnects++; } });
  t.receive(stateFrame(1));
  t.receive({ type: "closed" });
  t.drop();
  store.dispatch(addStory("S2"));
  store.sendCursor(0.5, 0.5);
  assert.equal(store.isClosed(), true);
  assert.deepEqual(t.sent, []);
  assert.equal(disconnects, 0, "a closed plan is not a lost connection");
});

test("nothing but the hello is sent before the welcome", () => {
  const t = fakeTransport();
  const store = createRoomStore({ transport: t, hello: HELLO });
  t.open();
  store.dispatch(addStory("S2"));
  assert.deepEqual(t.sent, [HELLO]);
});

test("command resolves by reqId", async () => {
  const { t, store } = joined();
  const first = store.command("newTeamLink");
  const second = store.command("close");
  assert.deepEqual(t.sent.map((m) => [m.type, m.name]), [["command", "newTeamLink"], ["command", "close"]]);
  const [a, b] = t.sent;
  assert.notEqual(a.reqId, b.reqId);
  t.receive({ type: "commandResult", reqId: b.reqId, ok: false, reason: "forbidden" });
  t.receive({ type: "commandResult", reqId: a.reqId, ok: true, link: "/plan/x#t=y" });
  assert.deepEqual(await first, { ok: true, link: "/plan/x#t=y" });
  assert.deepEqual(await second, { ok: false, reason: "forbidden" });
});

test("a pending command fails when the connection drops", async () => {
  const { t, store } = joined();
  const pending = store.command("close");
  t.drop();
  assert.deepEqual(await pending, { ok: false, reason: "failed" });
  assert.deepEqual(await store.command("close"), { ok: false, reason: "failed" });
});

test("an 'ended' frame ends the session, fails pending commands, calls onEnded not onClosed, and the following close does not call onDisconnect", async () => {
  const calls = /** @type {string[]} */ ([]);
  const { t, store } = joined({
    onEnded: () => calls.push("ended"), onClosed: () => calls.push("closed"), onDisconnect: () => calls.push("disconnect"),
  });
  const pending = store.command("newTeamLink");
  t.receive({ type: "ended" });
  t.drop();
  assert.deepEqual(await pending, { ok: false, reason: "failed" });
  assert.deepEqual(calls, ["ended"]);
  assert.equal(store.isClosed(), false);
  store.dispatch(addStory("S9"));
  assert.equal(t.sent.filter((f) => f.type === "op").length, 0);
});
