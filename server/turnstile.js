// @ts-check
/** Cloudflare Turnstile verification. Fails closed: only an explicit success for our hostname passes. */

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** @typedef {{ ok: true } | { ok: false, reason: "rejected" | "unavailable" }} TurnstileResult */
/** @typedef {(token: string, remoteip: string) => Promise<TurnstileResult>} TurnstileVerifier */

/** @type {TurnstileResult} */ const OK = Object.freeze({ ok: true });
/** @type {TurnstileResult} */ const REJECTED = Object.freeze({ ok: false, reason: "rejected" });
/** @type {TurnstileResult} */ const UNAVAILABLE = Object.freeze({ ok: false, reason: "unavailable" });

/**
 * @param {{ secret: string, token: string, remoteip: string, fetchImpl: typeof fetch, timeoutMs: number }} p
 * @returns {Promise<any | null>} the parsed siteverify body, or null when it cannot be had
 */
async function siteverify({ secret, token, remoteip, fetchImpl, timeoutMs }) {
  const body = new URLSearchParams({ secret, response: String(token), remoteip: String(remoteip) });
  try {
    const res = await fetchImpl(SITEVERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const result = await res.json();
    return result !== null && typeof result === "object" ? result : null;
  } catch {
    return null;
  }
}

/**
 * @param {{ secret: string, expectedHostname: string, fetchImpl?: typeof fetch, timeoutMs?: number }} opts
 * @returns {TurnstileVerifier}
 */
export function createTurnstileVerifier({ secret, expectedHostname, fetchImpl = fetch, timeoutMs = 5000 }) {
  if (!secret) throw new Error("Turnstile secret is required");
  if (!expectedHostname) throw new Error("Turnstile expectedHostname is required");
  return async (token, remoteip) => {
    const result = await siteverify({ secret, token, remoteip, fetchImpl, timeoutMs });
    if (result === null) return UNAVAILABLE;
    return result.success === true && result.hostname === expectedHostname ? OK : REJECTED;
  };
}

/** @param {Record<string, string | undefined>} env */
export function readTurnstileConfig(env) {
  for (const name of ["TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY"]) {
    if (!env[name]) throw new Error(`${name} is required`);
  }
  return {
    siteKey: /** @type {string} */ (env.TURNSTILE_SITE_KEY),
    secret: /** @type {string} */ (env.TURNSTILE_SECRET_KEY),
    expectedHostname: env.TURNSTILE_EXPECTED_HOSTNAME || "sprintplan.uk",
  };
}
