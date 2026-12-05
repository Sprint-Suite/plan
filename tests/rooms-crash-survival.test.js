// @ts-check
/**
 * The plan service must survive hostile input from any socket, admitted or
 * not. Runs the real server in a child process and asserts it is still serving
 * afterwards.
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { connect as tcpConnect } from "node:net";

import { join, openSocket, teamHello, TEST_ORIGIN } from "./helpers/plan-harness.js";

/** @type {import("node:child_process").ChildProcess} */
let child;
let port = 0;
/** @type {any} */ let plan;
/** @type {any} */ let corrupt;
let exited = false;

before(async () => {
  child = spawn(process.execPath, ["tests/fixtures/rooms-child.js"], { stdio: ["ignore", "pipe", "pipe"] });
  child.on("exit", () => { exited = true; });
  ({ port, plan, corrupt } = await new Promise((resolve, reject) => {
    child.stdout?.on("data", (d) => {
      const m = /READY (.*)/.exec(d.toString());
      if (m) resolve(JSON.parse(m[1]));
    });
    child.on("exit", (code) => reject(new Error(`child exited early: ${code}`)));
  }));
});
after(() => { child.kill(); });

const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const wsUrl = () => `ws://127.0.0.1:${port}`;

async function assertAlive() {
  await wait(150);
  assert.equal(exited, false, "plan service process exited");
  const res = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(res.status, 200);
}

/** Join the seeded plan; resolves once the state frame arrives. */
const connect = async (name = "x") => (await join(wsUrl(), teamHello(plan, name))).ws;

const HOSTILE_FRAMES = [
  "null",
  "42",
  '"str"',
  "[]",
  '{"type":"op","opId":"h"}',
  '{"type":"op","opId":"h","op":null}',
  '{"type":"op","opId":"h","op":{"type":{"toString":null}}}',
  '{"type":"op","opId":"h","op":{"type":"EDIT_STORY","payload":null}}',
  '{"type":"op","opId":"h","op":{"type":"ADD_STORY","payload":{"epicId":{"toString":null}}}}',
  '{"type":"cursor","x":null}',
  '{"type":"hello","planId":{"toString":null}}',
];

for (const frame of HOSTILE_FRAMES) {
  test(`service survives ws frame ${frame}`, async () => {
    const ws = await connect();
    ws.send(frame);
    await assertAlive();
    ws.close();
  });

  test(`service survives ${frame} as the first frame, and closes that socket 1008`, async () => {
    const s = openSocket(wsUrl());
    await s.opened;
    s.ws.send(frame);
    assert.equal(await s.closed, 1008);
    await assertAlive();
  });
}

test("a hostile frame from one client does not stop a valid op reaching others", async () => {
  const a = await connect();
  const b = await connect();
  const got = new Promise((resolve) => b.on("message", (d) => {
    const m = JSON.parse(d.toString());
    if (m.type === "op") resolve(m);
  }));
  a.send("null");
  a.send(JSON.stringify({ type: "op", opId: "1", op: { type: "SET_PLAN_TITLE", payload: "ok" } }));
  const m = /** @type {any} */ (await got);
  assert.equal(m.op.type, "SET_PLAN_TITLE");
  a.close(); b.close();
});

test("service survives a join to a plan whose stored document is corrupt", async () => {
  const s = openSocket(wsUrl());
  await s.opened;
  s.ws.send(JSON.stringify({ type: "hello", ...teamHello(corrupt, "x") }));
  await s.closed;
  assert.equal(s.frames.some((f) => f.type === "state"), false);
  await assertAlive();
});

test("service survives a socket reset while the upgrade is awaiting its hello", async () => {
  const sock = tcpConnect(port, "127.0.0.1");
  sock.on("error", () => {});
  await new Promise((resolve) => sock.once("connect", resolve));
  sock.write(
    `GET / HTTP/1.1\r\nHost: x\r\nOrigin: ${TEST_ORIGIN}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
    "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
  );
  await wait(20);
  sock.resetAndDestroy();
  await assertAlive();
});

test("an op with a malformed opId is not committed", async () => {
  let deep = "\"x\"";
  for (let i = 0; i < 10000; i++) deep = `[${deep}]`;
  const a = await connect();
  a.send(`{"type":"op","opId":${deep},"op":{"type":"SET_PLAN_TITLE","payload":"deep-opid"}}`);
  await wait(150);
  const b = await join(wsUrl(), teamHello(plan, "y"));
  assert.notEqual(b.state.doc.meta.title, "deep-opid");
  a.close(); b.ws.close();
});
