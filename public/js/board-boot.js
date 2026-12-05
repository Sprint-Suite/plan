// @ts-check
/**
 * Joining the plan named by the URL: read the link, say hello, and hand back
 * a welcomed room store, or show why there is no board. Every page load ends
 * in exactly one of: a store, the not-found state, or the connection-lost modal.
 */

import { createRoomStore, wsTransport } from "./sync-client.js";
import { promptForName } from "./room-gate.js";
import {
  planIdFromPath, readAndStripFragment, buildHello,
  loadToken, saveToken, clearToken, loadName, saveName,
} from "./session.js";

const NOT_FOUND = "This plan doesn't exist or has been closed.";
/** @type {Record<string, string>} */
const REFUSALS = {
  full: "This plan has reached its participant limit.",
  busy: "This plan is busy right now. Reload to try again.",
};

/**
 * @typedef {Partial<import("./sync-client.js").Callbacks> & { onDisconnect: () => void }} BoardHandlers
 * @typedef {ReturnType<typeof createRoomStore>} RoomStore
 * @typedef {{ store: RoomStore, welcome?: Parameters<import("./sync-client.js").Callbacks["onWelcome"]>[0], reason?: string, name?: string | null }} Attempt
 */

/** Replace the page with a notice and a link to start a new plan. @param {string} [message] */
export function showNotFound(message = NOT_FOUND) {
  const text = document.getElementById("not-found-text");
  if (text) text.textContent = message;
  document.getElementById("not-found")?.removeAttribute("hidden");
  document.body.dataset.state = "not-found";
}

/** Open one socket and settle on its first outcome. @param {object} hello @param {BoardHandlers} handlers @returns {Promise<Attempt>} */
function connect(hello, handlers) {
  return new Promise((resolve) => {
    const url = location.origin.replace(/^http/, "ws") + "/";
    const store = createRoomStore({
      ...handlers,
      transport: wsTransport(url),
      hello,
      onWelcome: (welcome) => resolve({ store, welcome }),
      onRefused: (reason) => resolve({ store, reason }),
      onDisconnect: () => { resolve({ store, reason: "lost" }); handlers.onDisconnect(); },
    });
  });
}

/**
 * A stored token is tried first. If the server no longer knows it, it is
 * forgotten, and a secret in the link gets one fresh join.
 * @param {string} planId @param {import("./session.js").Fragment} frag @param {BoardHandlers} handlers
 * @returns {Promise<Partial<Attempt>>}
 */
async function admit(planId, frag, handlers) {
  const token = loadToken(localStorage, planId);
  let name = loadName(localStorage);
  const hasSecret = Boolean(frag.teamSecret || frag.facilitatorSecret);
  if (!token && !hasSecret) return { reason: "not_found" };
  if (!token && !name) name = await promptForName();
  const first = await connect(buildHello({ planId, token, frag, name }), handlers);
  if (first.reason !== "not_found" || !token) return { ...first, name };
  clearToken(localStorage, planId);
  if (!hasSecret) return first;
  name = name ?? await promptForName();
  return { ...(await connect(buildHello({ planId, token: null, frag, name }), handlers)), name };
}

/**
 * @param {BoardHandlers} handlers
 * @returns {Promise<{ store: RoomStore, isFacilitator: boolean, teamLink?: string } | null>}
 */
export async function bootPlan(handlers) {
  const frag = readAndStripFragment(location, history);
  const planId = planIdFromPath(location.pathname);
  const result = planId ? await admit(planId, frag, handlers) : { reason: "not_found" };
  if (!planId || !result.welcome || !result.store) {
    if (result.reason !== "lost") showNotFound(REFUSALS[result.reason ?? ""]);
    return null;
  }
  if (result.welcome.participantToken) saveToken(localStorage, planId, result.welcome.participantToken);
  if (result.name) saveName(localStorage, result.name);
  return { store: result.store, isFacilitator: result.welcome.isFacilitator, teamLink: result.welcome.teamLink };
}
