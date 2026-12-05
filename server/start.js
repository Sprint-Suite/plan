// @ts-check
/**
 * Production entrypoint for the plan service; systemd runs this (see
 * deploy/sprintplan-rooms.service). It only wires env and lifecycle.
 *
 * Env:
 *   PORT          listen port on 127.0.0.1 (default 3014; apache proxies to it)
 *   ROOMS_DB      persistent better-sqlite3 file (NOT under public/); default /var/www/plan/data/rooms.db
 *   SERVE_STATIC  "1" to let node serve public/ too; default off (apache owns static)
 *   PUBLIC_ORIGIN comma-separated origins allowed to open the websocket
 *   TURNSTILE_TEST_BYPASS  "1" accepts every Turnstile token; development only,
 *                 refused when NODE_ENV is "production"
 */

import { openDb } from "./db.js";
import { startServer } from "./server.js";

const PORT = Number(process.env.PORT) || 3014;
const ROOMS_DB = process.env.ROOMS_DB || "/var/www/plan/data/rooms.db";
const SERVE_STATIC = process.env.SERVE_STATIC === "1";
const ALLOWED_ORIGINS = (process.env.PUBLIC_ORIGIN ?? "").split(",").map((o) => o.trim()).filter(Boolean);
const TURNSTILE_BYPASS = process.env.TURNSTILE_TEST_BYPASS === "1";

if (TURNSTILE_BYPASS && process.env.NODE_ENV === "production") {
  console.error("TURNSTILE_TEST_BYPASS is not allowed when NODE_ENV=production");
  process.exit(1);
}
/** @type {import("./turnstile.js").TurnstileVerifier | undefined} */
const verifyTurnstile = TURNSTILE_BYPASS ? async () => ({ ok: true }) : undefined;

const db = openDb(ROOMS_DB);
const server = await startServer({ db, port: PORT, serveStatic: SERVE_STATIC, allowedOrigins: ALLOWED_ORIGINS, verifyTurnstile });
console.log(`sprintplan rooms service listening on ${server.httpUrl} (db=${ROOMS_DB}, serveStatic=${SERVE_STATIC})`);
if (TURNSTILE_BYPASS) console.warn("TURNSTILE_TEST_BYPASS is on: plan creation is not bot-checked");

// Clean shutdown so systemd stop/restart releases the socket + db promptly.
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    console.log(`${sig} received — shutting down`);
    server.close();
    db.close();
    process.exit(0);
  });
}
