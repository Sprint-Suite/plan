// @ts-check
/**
 * Which hellos a page load sends, with the socket and the name prompt passed
 * in. At most three, in order: the stored token (with a Facilitator secret
 * from the link, to promote), the token alone, then the link's secret as a
 * new participant. A token is forgotten only when the server refuses it alone.
 */

import { buildHello, loadToken, clearToken, loadName } from "./session.js";

/**
 * @typedef {{ welcome?: any, reason?: string, store?: any, name?: string | null }} Outcome
 * @typedef {(hello: object) => Promise<Outcome>} Connect
 */

/** A stale Facilitator secret must not cost a still-valid membership. @param {Connect} connect @param {string} planId @param {string} token @param {import("./session.js").Fragment} frag */
async function joinWithToken(connect, planId, token, frag) {
  const first = await connect(buildHello({ planId, token, frag, name: null }));
  if (first.reason !== "not_found" || !frag.facilitatorSecret) return first;
  return connect(buildHello({ planId, token, frag: {}, name: null }));
}

/**
 * @param {{ planId: string, frag: import("./session.js").Fragment, local: import("./session.js").KeyStore | null,
 *   connect: Connect, promptName: () => Promise<string> }} p
 * @returns {Promise<Outcome>}
 */
export async function admitToPlan({ planId, frag, local, connect, promptName }) {
  const token = loadToken(local, planId);
  const hasSecret = Boolean(frag.teamSecret || frag.facilitatorSecret);
  if (token) {
    const outcome = await joinWithToken(connect, planId, token, frag);
    if (outcome.reason !== "not_found") return outcome;
    clearToken(local, planId);
    if (!hasSecret) return outcome;
  } else if (!hasSecret) {
    return { reason: "not_found" };
  }
  const name = loadName(local) ?? await promptName();
  return { ...(await connect(buildHello({ planId, token: null, frag, name }))), name };
}
