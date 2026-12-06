// @ts-check
/**
 * Which hellos a page load sends, with the socket and the name prompt passed
 * in. At most three, in order: the stored token (with a Facilitator secret
 * from the link, to promote), the token alone, then the link's secret as a
 * new participant. A token is forgotten only when the server refuses it alone,
 * and only if no other tab has replaced it meanwhile.
 */

import { buildHello, loadToken, clearTokenIf, loadName } from "./session.js";

/**
 * `hadToken`: a token was stored when the join began. `token`: the token this
 * tab is admitted with.
 * @typedef {{ welcome?: any, reason?: string, store?: any, name?: string | null, hadToken?: boolean, token?: string }} Outcome
 * @typedef {(hello: object) => Promise<Outcome>} Connect
 */

/** A stale Facilitator secret must not cost a still-valid membership. @param {Connect} connect @param {string} planId @param {string} token @param {import("./session.js").Fragment} frag */
async function joinWithToken(connect, planId, token, frag) {
  const first = await connect(buildHello({ planId, token, frag, name: null }));
  if (first.reason !== "not_found" || !frag.facilitatorSecret) return first;
  return connect(buildHello({ planId, token, frag: {}, name: null }));
}

/** @param {{ planId: string, frag: import("./session.js").Fragment, local: import("./session.js").KeyStore | null, connect: Connect, promptName: () => Promise<string> }} p @returns {Promise<Outcome>} */
async function joinFresh({ planId, frag, local, connect, promptName }) {
  const name = loadName(local) ?? await promptName();
  const outcome = await connect(buildHello({ planId, token: null, frag, name }));
  return { ...outcome, name, token: outcome.welcome?.participantToken };
}

/**
 * @param {{ planId: string, frag: import("./session.js").Fragment, local: import("./session.js").KeyStore | null,
 *   connect: Connect, promptName: () => Promise<string> }} p
 * @returns {Promise<Outcome>}
 */
export async function admitToPlan(p) {
  const { planId, frag, local, connect } = p;
  const token = loadToken(local, planId);
  const hadToken = Boolean(token);
  const hasSecret = Boolean(frag.teamSecret || frag.facilitatorSecret);
  if (token) {
    const outcome = await joinWithToken(connect, planId, token, frag);
    if (outcome.reason !== "not_found") return { ...outcome, hadToken, token };
    clearTokenIf(local, planId, token);
    if (!hasSecret) return { ...outcome, hadToken };
  } else if (!hasSecret) {
    return { reason: "not_found", hadToken };
  }
  return { ...(await joinFresh(p)), hadToken };
}
