// @ts-check
/**
 * Facilitator-only commands over the socket. The role is read from the
 * database on every command; nothing cached on the socket is trusted. Never
 * log a command result: it carries links.
 */

import { isFacilitator, rotateTeamSecret, rotateFacilitator, endSession as endSessionInDb } from "./db.js";
import { newSecret, hashSecret } from "./secrets.js";
import { planLink } from "./hello.js";

const NAMES = new Set(["close", "newTeamLink", "newFacilitatorLink", "endSession"]);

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
 * Each removed socket is marked and detached before anything that can throw:
 * the message guard ignores what it sends and no room traffic reaches it, even
 * if its close fails. One bad socket cannot stop the rest.
 * @param {any} hub @param {string} planId @param {Set<string>} removed
 */
function cutRemoved(hub, planId, removed) {
  const targets = hub.members(planId).filter((/** @type {any} */ s) => removed.has(s.meta.participantId));
  for (const s of targets) {
    s.meta.removed = true;
    hub.detach(planId, s);
  }
  for (const s of targets) {
    try {
      hub.send(s, { type: "ended" });
      s.close(1000);
    } catch {
      try { s.terminate(); } catch { /* already detached and ignored */ }
    }
  }
}

/** Tell each survivor (all Facilitators, by construction) the new link; a failed send stays silent. @param {any} hub @param {string} planId @param {string} link */
function sendTeamLink(hub, planId, link) {
  for (const s of hub.members(planId)) {
    try {
      hub.send(s, { type: "teamLink", link });
    } catch {
      console.error("endSession: a teamLink send failed");
    }
  }
}

/**
 * Removes every non-Facilitator. After the commit nothing may report failure:
 * the sockets are cut first, and only then are the survivors told.
 * @param {any} ctx @param {any} ws @param {string} planId
 */
function endSession({ db, hub }, ws, planId) {
  const teamSecret = newSecret();
  const removed = endSessionInDb(db, { planId, participantId: ws.meta.participantId, teamSecret });
  if (!removed) return { ok: false, reason: "forbidden" };
  cutRemoved(hub, planId, new Set(removed));
  const link = planLink(planId, "t", teamSecret);
  sendTeamLink(hub, planId, link);
  return { ok: true, link };
}

const ROTATIONS = /** @type {Record<string, (ctx: any, ws: any, planId: string) => any>} */ ({ newTeamLink, newFacilitatorLink, endSession });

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
  let result;
  try {
    result = ROTATIONS[name](ctx, ws, planId);
  } catch {
    result = { ok: false, reason: "failed" };
  }
  try {
    reply(ctx, ws, reqId, result);
  } catch {
    console.error("command reply failed");
  }
}
