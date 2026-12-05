// @ts-check
/**
 * Production entrypoint for the plan service; systemd runs this (see
 * deploy/sprintplan-rooms.service). It only wires env and lifecycle.
 *
 * Env:
 *   PORT          listen port on 127.0.0.1 (default 3014; apache proxies to it)
 *   ROOMS_DB      persistent better-sqlite3 file (NOT under public/); default /var/www/plan/data/rooms.db
 *   SERVE_STATIC  "1" to let node serve public/ too; default off (apache owns static)
 *   NODE_ENV      systemd sets "production"
 *   PUBLIC_ORIGIN required; comma-separated origins allowed to open the websocket
 *   TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY  required unless the bypass applies
 *   TURNSTILE_EXPECTED_HOSTNAME  default sprintplan.uk
 *   TURNSTILE_TEST_BYPASS  "1" accepts every Turnstile token; honoured only when
 *                 NODE_ENV is exactly "development" or "test", else start refuses
 */

import { openDb } from "./db.js";
import { startServer } from "./server.js";
import { createTurnstileVerifier, readTurnstileConfig } from "./turnstile.js";

const PORT = Number(process.env.PORT) || 3014;
const ROOMS_DB = process.env.ROOMS_DB || "/var/www/plan/data/rooms.db";
const SERVE_STATIC = process.env.SERVE_STATIC === "1";

/** @param {string} message @returns {never} */
function refuse(message) {
  console.error(message);
  process.exit(1);
}

/** @param {NodeJS.ProcessEnv} env */
function readConfig(env) {
  const allowedOrigins = (env.PUBLIC_ORIGIN ?? "").split(",").map((o) => o.trim()).filter(Boolean);
  if (allowedOrigins.length === 0) refuse("PUBLIC_ORIGIN is required (comma-separated origins)");
  if (env.TURNSTILE_TEST_BYPASS === "1") {
    if (env.NODE_ENV !== "development" && env.NODE_ENV !== "test") {
      refuse('TURNSTILE_TEST_BYPASS=1 requires NODE_ENV to be "development" or "test"');
    }
    return { allowedOrigins, bypass: true, siteKey: "bypass", verifyTurnstile: async () => ({ ok: true }) };
  }
  try {
    const { siteKey, secret, expectedHostname } = readTurnstileConfig(env);
    return { allowedOrigins, bypass: false, siteKey, verifyTurnstile: createTurnstileVerifier({ secret, expectedHostname }) };
  } catch (err) {
    return refuse(err instanceof Error ? err.message : String(err));
  }
}

const config = readConfig(process.env);

const db = openDb(ROOMS_DB);
const server = await startServer({ db, port: PORT, serveStatic: SERVE_STATIC, allowedOrigins: config.allowedOrigins, verifyTurnstile: config.verifyTurnstile, turnstileSiteKey: config.siteKey });
console.log(`sprintplan rooms service listening on ${server.httpUrl} (db=${ROOMS_DB}, serveStatic=${SERVE_STATIC})`);
if (config.bypass) console.warn("TURNSTILE_TEST_BYPASS is on: plan creation is not bot-checked");

// Clean shutdown so systemd stop/restart releases the socket + db promptly.
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    console.log(`${sig} received — shutting down`);
    server.close();
    db.close();
    process.exit(0);
  });
}
