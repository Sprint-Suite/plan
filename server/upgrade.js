// @ts-check
/**
 * The websocket upgrade and hello admission, cheapest checks first:
 *   1. Origin must be in allowedOrigins (403).
 *   2. The process-wide upgrade bucket and the pending ceiling (503).
 *   3. The unauthenticated-socket caps, per client address and global (503).
 *   4. The handshake; the first frame must then be a hello within helloTimeoutMs.
 *   5. A capacity reservation, then admitHello, then the room.
 * An unauthenticated slot is held from step 3 until admission or close.
 */

import { WebSocketServer } from "ws";

import { createTokenBucket, createUnauthGate } from "./limits.js";
import { clientAddress } from "./client-address.js";
import { parseHello, admitHello, welcomeFrame } from "./hello.js";
import { participantMeta, onConnection } from "./connection.js";

/** Reject a raw upgrade socket with an HTTP status line. */
function refuse(/** @type {any} */ socket, /** @type {number} */ code, /** @type {string} */ msg) {
  socket.write(`HTTP/1.1 ${code} ${msg}\r\n\r\n`);
  socket.destroy();
}

/** A refused hello: one frame naming the reason, then close 1008. */
function refuseHello(/** @type {any} */ hub, /** @type {any} */ ws, /** @type {string} */ reason) {
  hub.send(ws, { type: "refused", reason });
  ws.close(1008);
}

/** Lazy expiry hook: an expired plan found at admission is deleted through the hub here once hub.close exists. */
function closeExpiredPlan(/** @type {any} */ _ctx, /** @type {string} */ _planId) {}

/**
 * Attach the upgrade handler. Returns the unauthenticated-socket count, for tests.
 * @param {import("node:http").Server} httpServer @param {any} ctx
 */
export function attachUpgrades(httpServer, ctx) {
  const { limits, now } = ctx;
  // autoPong off: pongs go through the hub's backlog guard like every other send.
  // closeTimeout bounds how long a peer that ignores our close holds its slot.
  const wss = new WebSocketServer({ noServer: true, maxPayload: limits.maxFrameBytes, autoPong: false, closeTimeout: 1000 });
  const gates = {
    wss,
    bucket: createTokenBucket({ rate: limits.upgradeRate, burst: limits.upgradeBurst, now }),
    unauth: createUnauthGate({ perKey: limits.unauthPerAddress, global: limits.unauthGlobal }),
    pending: 0,
  };
  httpServer.on("upgrade", (req, socket, head) => onUpgrade(ctx, gates, req, socket, head));
  return { wss, unauthCount: gates.unauth.size };
}

/** @param {any} ctx @param {any} gates @param {any} req @param {any} socket @param {Buffer} head */
function onUpgrade(ctx, gates, req, socket, head) {
  socket.on("error", (/** @type {Error} */ e) => console.error("upgrade socket error:", e.message));
  const origin = req.headers.origin;
  if (typeof origin !== "string" || !ctx.allowedOrigins.includes(origin)) return refuse(socket, 403, "Forbidden");
  if (!gates.bucket.take() || gates.pending >= ctx.limits.maxPendingUpgrades) return refuse(socket, 503, "Busy");
  const release = gates.unauth.admit(clientAddress(req));
  if (!release) return refuse(socket, 503, "Busy");
  socket.once("close", release);
  gates.pending++;
  let settled = false;
  const settle = () => { if (!settled) { settled = true; gates.pending--; } };
  socket.once("close", settle);
  gates.wss.handleUpgrade(req, socket, head, (/** @type {any} */ ws) => {
    settle();
    awaitHello(ctx, ws, release);
  });
}

/** The first frame decides admission; nothing else is read until it has. */
function awaitHello(/** @type {any} */ ctx, /** @type {any} */ ws, /** @type {() => void} */ release) {
  ws.on("error", (/** @type {Error} */ e) => console.error("ws socket error:", e.message));
  const timer = setTimeout(() => ws.close(1008), ctx.limits.helloTimeoutMs);
  ws.once("close", () => clearTimeout(timer));
  ws.once("message", (/** @type {Buffer} */ data, /** @type {boolean} */ isBinary) => {
    clearTimeout(timer);
    try {
      onHello(ctx, ws, isBinary ? "" : data.toString(), release);
    } catch (e) {
      // Never the error message: a hello carries secrets.
      console.error("hello admission failed:", e instanceof Error ? e.name : "error");
      ws.terminate();
    }
  });
}

/**
 * The hub slot is reserved before admission, so a busy room refuses before a
 * participant row can be created; every path that does not enter releases it.
 * @param {any} ctx @param {any} ws @param {string} raw @param {() => void} release
 */
function onHello(ctx, ws, raw, release) {
  const { hub, limits } = ctx;
  const msg = parseHello(raw, limits);
  if (!msg) return refuseHello(hub, ws, "not_found");
  if (!hub.reserve(msg.planId)) return refuseHello(hub, ws, "busy");
  let entered = false;
  try {
    entered = admitAndEnter(ctx, ws, msg);
  } finally {
    if (!entered) hub.release(msg.planId);
  }
  if (entered) release();
}

/** @param {any} ctx @param {any} ws @param {import("./hello.js").HelloMsg} msg @returns {boolean} entered */
function admitAndEnter(ctx, ws, msg) {
  const result = admitHello(ctx.db, msg, { now: Date.now(), limits: ctx.limits });
  if (!result.ok) {
    if (result.reason === "expired") closeExpiredPlan(ctx, msg.planId);
    refuseHello(ctx.hub, ws, result.reason === "expired" ? "not_found" : result.reason);
    return false;
  }
  return enterRoom(ctx, ws, msg.planId, result);
}

/**
 * Everything that can fail runs before attach, so a failure never leaves a
 * socket in the hub. Returns false (socket terminated) if the plan cannot be loaded.
 * @param {any} ctx @param {any} ws @param {string} planId @param {any} admitted
 */
function enterRoom(ctx, ws, planId, admitted) {
  const { db, hub } = ctx;
  let room;
  let welcome;
  try {
    welcome = welcomeFrame(db, planId, admitted);
    ws.meta = participantMeta(ctx, planId, admitted, ws);
    room = hub.attach(planId, ws);
  } catch (e) {
    console.error(`plan ${planId} could not be entered:`, e instanceof Error ? e.message : e);
    ws.terminate();
    return false;
  }
  hub.send(ws, welcome);
  onConnection(ctx, ws, room);
  return true;
}
