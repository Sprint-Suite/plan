// @ts-check
/**
 * Joining the plan named by the URL: read the link, say hello, and hand back
 * a welcomed room store, or show why there is no board. Every page load ends
 * in exactly one of: a store, the not-found state, or the connection-lost modal.
 */

import { createRoomStore, wsTransport } from "./sync-client.js";
import { promptForName } from "./room-gate.js";
import { admitToPlan } from "./admission.js";
import {
  planIdFromPath, readAndStripFragment, safeStorage, pendingSecrets, clearPendingSecrets,
  saveToken, saveName,
} from "./session.js";

const NOT_FOUND = "This plan doesn't exist or has been closed.";
const TOKEN_REFUSED = "This plan has been closed, or the Facilitator ended your session. Ask them for a new link.";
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

/** @param {import("./session.js").KeyStore | null} local @param {string} planId @param {import("./admission.js").Outcome} result */
function remember(local, planId, { welcome, name }) {
  if (welcome?.participantToken) saveToken(local, planId, welcome.participantToken);
  if (name) saveName(local, name);
}

/** A refused stored token may mean the Facilitator ended the session; nothing else can tell. @param {import("./admission.js").Outcome} result */
function refusalText({ reason, hadToken }) {
  return reason === "not_found" && hadToken ? TOKEN_REFUSED : REFUSALS[reason ?? ""];
}

/**
 * @param {BoardHandlers} handlers
 * @returns {Promise<{ store: RoomStore, isFacilitator: boolean, teamLink?: string, token?: string } | null>}
 */
export async function bootPlan(handlers) {
  const raw = readAndStripFragment(location, history);
  const planId = planIdFromPath(location.pathname);
  if (!planId) {
    showNotFound();
    return null;
  }
  const local = safeStorage(() => localStorage);
  const tab = safeStorage(() => sessionStorage);
  const frag = pendingSecrets(tab, planId, raw);
  const result = await admitToPlan({ planId, frag, local, connect: (hello) => connect(hello, handlers), promptName: () => promptForName() });
  if (result.reason === "not_found" || result.welcome) clearPendingSecrets(tab, planId);
  if (!result.welcome || !result.store) {
    if (result.reason !== "lost") showNotFound(refusalText(result));
    return null;
  }
  remember(local, planId, result);
  return { store: result.store, isFacilitator: result.welcome.isFacilitator, teamLink: result.welcome.teamLink, token: result.token };
}
