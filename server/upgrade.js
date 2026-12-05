// @ts-check
/**
 * The websocket upgrade and hello admission, cheapest checks first:
 *   1. Origin must be in allowedOrigins (403).
 *   2. The process-wide upgrade bucket and the pending ceiling (503).
 *   3. The unauthenticated-socket caps, per client address and global (503).
 *   4. The handshake; the first frame must then be a hello within helloTimeoutMs,
 *      and the raw socket is cut once it sends more than a hello's worth of bytes.
 *   5. A capacity reservation, then admitHello, then the room.
 * An unauthenticated slot is held from step 3 until admission or close.
 */

import { WebSocketServer } from "ws";

import { createTokenBucket, createUnauthGate } from "./limits.js";
import { clientAddress } from "./client-address.js";
import { parseHello, admitHello, welcomeFrame } from "./hello.js";
import { participantMeta, onConnection } from "./connection.js";

/** Websocket frame header and mask bytes allowed on top of maxHelloBytes. */
const FRAME_OVERHEAD = 64;

/**
 * Count bytes read from a not-yet-admitted socket and destroy it past `max`,
 * before the websocket parser can buffer a large frame. Registered before the
 * handshake so it runs ahead of the parser. Returns the stop function.
 * @param {any} socket @param {Buffer} head @param {number} max
 */
function capUnadmittedBytes(socket, head, max) {
  let seen = head.length;
  const onData = (/** @type {Buffer} */ chunk) => {
    seen += chunk.length;
    if (seen > max) socket.destroy();
  };
  socket.on("data", onData);
  return () => socket.off("data", onData);
}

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

/** An expired plan found at admission is deleted through the hub, like the sweep would. */
function closeExpiredPlan(/** @type {any} */ ctx, /** @type {string} */ planId) {
  ctx.hub.close(planId, { idleCutoff: ctx.wallNow() - ctx.limits.planIdleMs });
}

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
  const stopCounting = capUnadmittedBytes(socket, head, ctx.limits.maxHelloBytes + FRAME_OVERHEAD);
  gates.pending++;
  let settled = false;
  const settle = () => { if (!settled) { settled = true; gates.pending--; } };
  socket.once("close", settle);
  gates.wss.handleUpgrade(req, socket, head, (/** @type {any} */ ws) => {
    settle();
    awaitHello(ctx, ws, release, stopCounting);
  });
}

/** The first frame decides admission; nothing else is read until it has. */
function awaitHello(/** @type {any} */ ctx, /** @type {any} */ ws, /** @type {() => void} */ release, /** @type {() => void} */ stopCounting) {
  ws.on("error", (/** @type {Error} */ e) => console.error("ws socket error:", e.message));
  const timer = setTimeout(() => ws.close(1008), ctx.limits.helloTimeoutMs);
  ws.once("close", () => clearTimeout(timer));
  ws.once("message", (/** @type {Buffer} */ data, /** @type {boolean} */ isBinary) => {
    clearTimeout(timer);
    stopCounting();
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
  // attach consumes the reservation, so entered is set the moment it succeeds.
  const slot = { entered: false };
  try {
    admitAndEnter(ctx, ws, msg, slot);
  } finally {
    if (slot.entered) release();
    else hub.release(msg.planId);
  }
}

/** @param {any} ctx @param {any} ws @param {import("./hello.js").HelloMsg} msg @param {{ entered: boolean }} slot */
function admitAndEnter(ctx, ws, msg, slot) {
  const result = admitHello(ctx.db, msg, { now: ctx.wallNow(), limits: ctx.limits });
  if (!result.ok) {
    if (result.reason === "expired") closeExpiredPlan(ctx, msg.planId);
    refuseHello(ctx.hub, ws, result.reason === "expired" ? "not_found" : result.reason);
    return;
  }
  enterRoom(ctx, ws, msg.planId, result, slot);
}

/** A participant promoted by a Facilitator link gains the controls on its other open sockets too. @param {any} hub @param {any} ws @param {string} planId @param {any} welcome */
function announcePromotion(hub, ws, planId, welcome) {
  for (const s of hub.membersOf(planId, ws.meta.participantId)) {
    if (s !== ws) hub.send(s, { type: "role", isFacilitator: true, teamLink: welcome.teamLink });
  }
}

/**
 * Everything that can fail runs before attach; a failure there terminates the
 * socket with the reservation still held. A throw after attach detaches it.
 * @param {any} ctx @param {any} ws @param {string} planId @param {any} admitted @param {{ entered: boolean }} slot
 */
function enterRoom(ctx, ws, planId, admitted, slot) {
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
    return;
  }
  slot.entered = true;
  try {
    hub.send(ws, welcome);
    if (admitted.promoted) announcePromotion(hub, ws, planId, welcome);
    onConnection(ctx, ws, room);
  } catch (e) {
    hub.detach(planId, ws);
    ws.terminate();
    throw e;
  }
}
