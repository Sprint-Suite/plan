// @ts-check
/**
 * Browser-side credentials for a plan. Secrets arrive in the URL fragment and
 * leave this browser only in a websocket hello. `location`, `history` and the
 * storage are passed in so this stays testable without a DOM.
 */

const PLAN_PATH = /^\/plan\/([A-Za-z0-9_-]{22})$/;
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const TOKEN_PREFIX = "sprintplan:pt:";
const NAME_KEY = "sprintplan:name";
const PENDING_PREFIX = "sprintplan:pending:";

/**
 * @typedef {{ teamSecret?: string, facilitatorSecret?: string, malformed?: true }} Fragment
 * @typedef {Pick<Storage, "getItem" | "setItem" | "removeItem">} KeyStore
 */

/** @param {string} pathname @returns {string | null} */
export function planIdFromPath(pathname) {
  return PLAN_PATH.exec(pathname)?.[1] ?? null;
}

/**
 * Must run before anything that can yield, so the secrets leave the address
 * bar and the history entry at once. `malformed` means a fragment was present
 * but did not hold a well-formed link.
 * @param {{ hash: string, href: string, pathname: string, search: string }} loc
 * @param {{ state: any, replaceState: (data: any, unused: string, url: string) => void }} hist
 * @returns {Fragment}
 */
export function readAndStripFragment(loc, hist) {
  const raw = loc.hash.slice(1);
  if (loc.href.includes("#")) hist.replaceState(hist.state, "", loc.pathname + loc.search);
  if (!raw) return {};
  const params = new URLSearchParams(raw);
  const t = params.get("t");
  const f = params.get("f");
  const bad = (/** @type {string | null} */ v) => v !== null && !SECRET.test(v);
  if ((t === null && f === null) || bad(t) || bad(f)) return { malformed: true };
  /** @type {Fragment} */
  const out = {};
  if (t !== null) out.teamSecret = t;
  if (f !== null) out.facilitatorSecret = f;
  return out;
}

/**
 * A stored participant token is the identity, so it is never sent with a team
 * secret (the server refuses that pair). A Facilitator secret may ride with
 * either, to promote.
 * @param {{ planId: string, token: string | null, frag: Fragment, name: string | null }} p
 */
export function buildHello({ planId, token, frag, name }) {
  /** @type {Record<string, string>} */
  const hello = { type: "hello", planId };
  if (token) hello.participantToken = token;
  else {
    if (name) hello.name = name;
    if (frag.teamSecret) hello.teamSecret = frag.teamSecret;
  }
  if (frag.facilitatorSecret) hello.facilitatorSecret = frag.facilitatorSecret;
  return hello;
}

/**
 * The Storage a getter returns, or null when even reading the property throws
 * (storage blocked by the browser). Every helper below is a no-op on null.
 * @param {() => Storage} get @returns {Storage | null}
 */
export function safeStorage(get) {
  try {
    return get() ?? null;
  } catch {
    return null;
  }
}

/** @param {KeyStore | null} store @param {string} key */
function read(store, key) {
  try {
    return store?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** Storage full or blocked: the session still works until the tab closes. @param {() => void} fn */
function quietly(fn) {
  try {
    fn();
  } catch {
    // nothing to do
  }
}

/** @param {KeyStore | null} store @param {string} planId */
export const loadToken = (store, planId) => read(store, TOKEN_PREFIX + planId);
/** @param {KeyStore | null} store @param {string} planId @param {string} token */
export const saveToken = (store, planId, token) => quietly(() => store?.setItem(TOKEN_PREFIX + planId, token));
/** Clears only if `token` is still the stored one: another tab may have saved a newer token. @param {KeyStore | null} store @param {string} planId @param {string} token */
export const clearTokenIf = (store, planId, token) => {
  if (loadToken(store, planId) === token) quietly(() => store?.removeItem(TOKEN_PREFIX + planId));
};
/** @param {KeyStore | null} store */
export const loadName = (store) => read(store, NAME_KEY);
/** @param {KeyStore | null} store @param {string} name */
export const saveName = (store, name) => quietly(() => store?.setItem(NAME_KEY, name));

/** @param {string | null} raw @returns {Fragment | null} the well-formed secrets in a stored copy */
function parseSecrets(raw) {
  try {
    const { teamSecret, facilitatorSecret } = JSON.parse(raw ?? "null") ?? {};
    /** @type {Fragment} */
    const out = {};
    if (typeof teamSecret === "string" && SECRET.test(teamSecret)) out.teamSecret = teamSecret;
    if (typeof facilitatorSecret === "string" && SECRET.test(facilitatorSecret)) out.facilitatorSecret = facilitatorSecret;
    return out.teamSecret || out.facilitatorSecret ? out : null;
  } catch {
    return null;
  }
}

/**
 * The link's secrets for this plan, kept for the tab until a welcome arrives,
 * so a reload after a failed first join can try again. A fresh fragment
 * replaces the kept copy; with no fragment the kept copy is used.
 * @param {KeyStore | null} store tab-scoped storage @param {string} planId @param {Fragment} frag
 * @returns {Fragment}
 */
export function pendingSecrets(store, planId, frag) {
  const key = PENDING_PREFIX + planId;
  if (frag.teamSecret || frag.facilitatorSecret) {
    quietly(() => store?.setItem(key, JSON.stringify(frag)));
    return frag;
  }
  if (frag.malformed) return frag;
  return parseSecrets(read(store, key)) ?? frag;
}

/** @param {KeyStore | null} store @param {string} planId */
export const clearPendingSecrets = (store, planId) => quietly(() => store?.removeItem(PENDING_PREFIX + planId));

const NEW_PREFIX = "sprintplan:new:";

/** Leave a just-created plan's secrets for the board's one-time links panel. @param {KeyStore | null} store @param {string} planId @param {{ facilitatorSecret: string, teamSecret: string }} secrets */
export function saveNewPlanSecrets(store, planId, { facilitatorSecret, teamSecret }) {
  quietly(() => store?.setItem(NEW_PREFIX + planId, JSON.stringify({ facilitatorSecret, teamSecret })));
}

/** @param {KeyStore | null} store @param {string} key */
export const readItem = (store, key) => read(store, key);

/**
 * The secrets the splash left for a just-created plan. Read once and removed
 * at once; null unless both have the secret shape.
 * @param {KeyStore | null} store @param {string} planId
 * @returns {{ facilitatorSecret: string, teamSecret: string } | null}
 */
export function takeNewPlanSecrets(store, planId) {
  const key = NEW_PREFIX + planId;
  const raw = read(store, key);
  quietly(() => store?.removeItem(key));
  if (raw === null) return null;
  try {
    const { facilitatorSecret, teamSecret } = JSON.parse(raw);
    return SECRET.test(facilitatorSecret) && SECRET.test(teamSecret) ? { facilitatorSecret, teamSecret } : null;
  } catch {
    return null;
  }
}
