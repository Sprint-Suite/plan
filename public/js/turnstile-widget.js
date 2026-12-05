// @ts-check
/**
 * Loads Cloudflare Turnstile and renders the widget explicitly. A blocked,
 * hung or API-less script and a widget error all report through onUnavailable.
 */

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const LOAD_TIMEOUT_MS = 10000;

/** @typedef {{ render: (el: string | HTMLElement, opts: object) => string, reset: (id: string) => void }} TurnstileApi */

/** Checks the API itself, since an element with id "turnstile" is also window.turnstile. @returns {TurnstileApi | null} */
function readyApi() {
  const t = /** @type {any} */ (window).turnstile;
  return typeof t?.render === "function" ? t : null;
}

/** @param {() => void} onUnavailable @returns {Promise<TurnstileApi>} */
function loadScript(onUnavailable) {
  return new Promise((resolve) => {
    const script = document.createElement("script");
    const timer = setTimeout(() => { if (!readyApi()) onUnavailable(); }, LOAD_TIMEOUT_MS);
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => {
      clearTimeout(timer);
      const api = readyApi();
      if (api) resolve(api);
      else onUnavailable();
    };
    script.onerror = () => {
      clearTimeout(timer);
      onUnavailable();
    };
    document.head.appendChild(script);
  });
}

async function fetchSiteKey() {
  const res = await fetch("/api/config");
  if (!res.ok) throw new Error("config unavailable");
  return /** @type {string} */ ((await res.json()).turnstileSiteKey);
}

/**
 * @param {string} selector
 * @param {{ onToken: (t: string) => void, onExpired: () => void, onUnavailable: () => void }} cb
 * @returns {Promise<{ reset: () => void }>}
 */
export async function mountTurnstile(selector, { onToken, onExpired, onUnavailable }) {
  const [turnstile, sitekey] = await Promise.all([loadScript(onUnavailable), fetchSiteKey()]);
  const widgetId = turnstile.render(selector, {
    sitekey,
    size: "flexible",
    callback: onToken,
    "expired-callback": onExpired,
    "error-callback": () => { onUnavailable(); return true; },
  });
  return { reset: () => turnstile.reset(widgetId) };
}
