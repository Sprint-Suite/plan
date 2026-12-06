// @ts-check
/**
 * An admitted socket: its per-connection metadata, presence, the cursor relay
 * and the op loop. Every op runs through applyOp (reduce -> validatePlan ->
 * commit BEFORE broadcast).
 */

import { WebSocket } from "ws";
import { applyOp } from "./rooms.js";
import { handleCommand } from "./commands.js";
import { createTokenBucket } from "./limits.js";
import { newId } from "../public/js/ids.js";
import { PALETTE, paletteColour, pickColourIndex } from "../public/js/cursors.js";

/**
 * Per-connection identity, colour and rate buckets. `id` is the socket's
 * presence id; `participantId` is the stored participant it speaks for.
 * @param {any} ctx @param {string} planId @param {{ participantId: string, name: string }} admitted @param {any} ws
 */
export function participantMeta({ hub, limits, now }, planId, admitted, ws) {
  // The lowest palette index no other socket holds, so a leaver's colour is
  // reused first and two participants never collide below palette size.
  const used = hub.members(planId).filter((/** @type {any} */ s) => s !== ws).map((/** @type {any} */ s) => s.meta.colourIndex);
  const colourIndex = pickColourIndex(used, PALETTE.length);
  return {
    roomId: planId, participantId: admitted.participantId, name: admitted.name, id: newId("p"),
    colourIndex, colour: paletteColour(colourIndex),
    opBucket: createTokenBucket({ rate: limits.opRate, burst: limits.opBurst, now }),
    cursorBucket: createTokenBucket({ rate: limits.cursorRate, burst: limits.cursorBurst, now }),
    cursorVisible: false,
  };
}

/** The room's participants, server-derived from its sockets; never plan state. */
function broadcastPresence(/** @type {any} */ hub, /** @type {string} */ roomId) {
  const participants = hub.members(roomId).map((/** @type {any} */ ws) => {
    const m = ws.meta;
    return { id: m.id, name: m.name, colour: m.colour };
  });
  hub.broadcast(roomId, { type: "presence", participants });
}

/** Sends the state and presence, then serves the socket until it closes. */
export function onConnection(/** @type {any} */ ctx, /** @type {any} */ ws, /** @type {any} */ room) {
  const { hub } = ctx;
  const { roomId } = ws.meta;
  hub.send(ws, { type: "state", doc: room.doc, version: room.version });
  broadcastPresence(hub, roomId);
  ws.on("ping", (/** @type {Buffer} */ data) => hub.pong(ws, data));
  ws.on("pong", () => hub.markAlive(ws));
  ws.on("message", (/** @type {any} */ data) => {
    try {
      handleMessage(ctx, ws, room, data);
    } catch (e) {
      console.error("ws message handling failed:", e);
    }
  });
  ws.on("close", () => { hub.detach(roomId, ws); broadcastPresence(hub, roomId); });
}

/**
 * Ephemeral cursor relay to the OTHER sockets: never touches the document. The
 * frame is rebuilt from {id, x, y | gone}. Positions spend the cursor bucket; a
 * 'gone' is relayed only for a cursor that is currently visible, so repeated
 * 'gone' frames cannot flood the room.
 */
function relayCursor(/** @type {any} */ hub, /** @type {any} */ ws, /** @type {any} */ msg) {
  const m = ws.meta;
  if (msg.gone === true) {
    if (!m.cursorVisible) return;
    m.cursorVisible = false;
    hub.broadcast(m.roomId, { type: "cursor", id: m.id, gone: true }, ws);
    return;
  }
  if (!Number.isFinite(msg.x) || !Number.isFinite(msg.y) || !m.cursorBucket.take()) return;
  m.cursorVisible = true;
  hub.broadcast(m.roomId, { type: "cursor", id: m.id, x: msg.x, y: msg.y }, ws);
}

/** Unknown types, including a repeated hello, are ignored, as is anything from a removed or closing socket. */
function handleMessage(/** @type {any} */ ctx, /** @type {any} */ ws, /** @type {any} */ room, /** @type {any} */ data) {
  if (ws.meta.removed || ws.readyState !== WebSocket.OPEN) return;
  let msg;
  try { msg = JSON.parse(data.toString()); } catch { return; }
  if (msg === null || typeof msg !== "object" || Array.isArray(msg)) return;
  const { db, hub, limits, wallNow } = ctx;
  if (msg.type === "cursor") return relayCursor(hub, ws, msg);
  if (msg.type === "command") return handleCommand(ctx, ws, msg);
  // opId is echoed in the ack/nack, so bound it before anything commits.
  if (msg.type !== "op" || typeof msg.opId !== "string" || msg.opId.length > 64) return;
  const nack = (/** @type {string} */ reason) => hub.send(ws, { type: "nack", opId: msg.opId, reason });
  if (!ws.meta.opBucket.take()) return nack("too many changes, slow down");

  const now = wallNow();
  const result = applyOp(db, room, { type: msg.op?.type, payload: msg.op?.payload }, limits, { now, cutoff: now - limits.planIdleMs });
  // A gone or expired plan is closed for everyone, never nacked as if live.
  if (!result.ok) return "closed" in result ? hub.close(ws.meta.roomId) : nack(result.reason);
  // The EFFECTIVE op is broadcast (the merged full payload for EDIT_STORY), so
  // every client reduces a complete payload.
  hub.broadcast(ws.meta.roomId, { type: "op", opId: msg.opId, op: result.op, version: result.version });
}
