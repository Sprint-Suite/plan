// @ts-check
/**
 * Facilitator-only commands over the socket. The role is read from the
 * database on every command; nothing cached on the socket is trusted. Never
 * log a command result: it carries links.
 */

import { isFacilitator, rotateTeamSecret, rotateFacilitator } from "./db.js";
import { newSecret, hashSecret } from "./secrets.js";
import { planLink } from "./hello.js";

const NAMES = new Set(["close", "newTeamLink", "newFacilitatorLink"]);

/** @param {any} ctx @param {any} ws @param {string} reqId @param {any} result */
function reply({ hub }, ws, reqId, result) {
  hub.send(ws, { type: "commandResult", reqId, ...result });
}

/** @param {any} ctx @param {any} ws @param {string} planId */
function newTeamLink({ db, hub }, ws, planId) {
  const teamSecret = newSecret();
  if (!rotateTeamSecret(db, { planId, participantId: ws.meta.participantId, teamSecret })) return { ok: false, reason: "forbidden" };
  const link = planLink(planId, "t", teamSecret);
  for (const s of hub.members(planId)) {
    if (isFacilitator(db, s.meta.participantId, planId)) hub.send(s, { type: "teamLink", link });
  }
  return { ok: true, link };
}

/** Sockets of every participant who lost the role are told, whoever they are. @param {any} ctx @param {any} ws @param {string} planId */
function newFacilitatorLink({ db, hub }, ws, planId) {
  const secret = newSecret();
  const done = rotateFacilitator(db, { planId, participantId: ws.meta.participantId, facilitatorHash: hashSecret(secret) });
  if (!done) return { ok: false, reason: "forbidden" };
  /** @type {Map<string, boolean>} */
  const stillFacilitator = new Map();
  for (const s of hub.members(planId)) {
    const pid = s.meta.participantId;
    if (!stillFacilitator.has(pid)) stillFacilitator.set(pid, isFacilitator(db, pid, planId));
    if (!stillFacilitator.get(pid)) hub.send(s, { type: "role", isFacilitator: false });
  }
  return { ok: true, link: planLink(planId, "f", secret) };
}

/**
 * The issuer hears ok:true only after the delete, while its socket is still
 * open, and before closed. Exactly one result is ever sent: once answered,
 * a later failure stays silent.
 * @param {any} ctx @param {any} ws @param {string} reqId
 */
function closePlan(ctx, ws, reqId) {
  const planId = ws.meta.roomId;
  let answered = false;
  const answer = (/** @type {any} */ result) => {
    if (answered) return;
    answered = true;
    reply(ctx, ws, reqId, result);
  };
  try {
    if (!isFacilitator(ctx.db, ws.meta.participantId, planId)) return answer({ ok: false, reason: "forbidden" });
    if (!ctx.hub.close(planId, { beforeShutdown: () => answer({ ok: true }) })) answer({ ok: false, reason: "failed" });
  } catch (e) {
    console.error("close command failed:", e instanceof Error ? e.name : "error");
    answer({ ok: false, reason: "failed" });
  }
}

/**
 * @param {any} ctx @param {any} ws @param {any} msg a parsed client frame of type "command"
 */
export function handleCommand(ctx, ws, msg) {
  const { reqId, name } = msg;
  if (typeof reqId !== "string" || reqId.length === 0 || reqId.length > 64 || !NAMES.has(name)) return;
  if (!ws.meta.opBucket.take()) return reply(ctx, ws, reqId, { ok: false, reason: "failed" });
  if (name === "close") return closePlan(ctx, ws, reqId);
  const planId = ws.meta.roomId;
  try {
    reply(ctx, ws, reqId, name === "newTeamLink" ? newTeamLink(ctx, ws, planId) : newFacilitatorLink(ctx, ws, planId));
  } catch {
    reply(ctx, ws, reqId, { ok: false, reason: "failed" });
  }
}
