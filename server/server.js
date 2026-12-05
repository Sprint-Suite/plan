// @ts-check
/**
 * The plan service: an express app (POST /api/plans, GET /api/config, /health)
 * plus a websocket server.
 *   - Upgrades are Origin-checked and rate limited, then authenticated by a
 *     first-message hello (upgrade.js, hello.js).
 *   - Each active plan has ONE authoritative document (room-hub.js); admitted
 *     sockets are served by connection.js.
 *   - Limits (limits.js) bound frames, documents, rates and connections.
 */

import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { dirname, join as pathJoin } from "node:path";
import express from "express";

import { makeSecurityHeaders } from "./middleware/securityHeaders.js";
import { LIMITS } from "./limits.js";
import { createRoomHub, sweepIdlePlans } from "./room-hub.js";
import { mountCreatePlan } from "./create-plan.js";
import { attachUpgrades } from "./upgrade.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLAN_ID = /^[A-Za-z0-9_-]{22}$/;

/** Without a configured verifier, creation is refused rather than allowed. */
const refuseAll = async () => /** @type {const} */ ({ ok: false, reason: "unavailable" });

/** @param {any} db @param {any} limits @param {() => number} now @param {{ serveStatic: boolean, verifyTurnstile: any, turnstileSiteKey: string }} o */
function createApp(db, limits, now, { serveStatic, verifyTurnstile, turnstileSiteKey }) {
  const app = express();
  app.disable("x-powered-by");
  app.use(makeSecurityHeaders()); // first, so headers cover every response
  app.get("/health", (/** @type {any} */ _req, /** @type {any} */ res) => res.json({ ok: true }));
  mountCreatePlan(app, { db, limits, verifyTurnstile, siteKey: turnstileSiteKey, now });
  if (serveStatic) serveBoard(app);
  return app;
}

/** The static app, with /plan/<id> serving the board page and /privacy the privacy note. @param {any} app */
function serveBoard(app) {
  const publicDir = pathJoin(__dirname, "..", "public");
  app.get("/plan/:id", (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
    if (!PLAN_ID.test(req.params.id)) return next();
    res.sendFile(pathJoin(publicDir, "board.html"));
  });
  app.get("/privacy", (/** @type {any} */ _req, /** @type {any} */ res) => res.sendFile(pathJoin(publicDir, "privacy.html")));
  app.use(express.static(publicDir));
}

/** A failed sweep is logged; the next interval tries again. @param {Parameters<typeof sweepIdlePlans>[0]} opts */
function sweepSafely(opts) {
  try {
    sweepIdlePlans(opts);
  } catch (e) {
    console.error("idle sweep failed:", e instanceof Error ? e.message : e);
  }
}

/**
 * Start the server. Each instance holds its own hub, so tests are isolated.
 * `limits` overrides individual LIMITS; `now` is the monotonic clock for every
 * limiter; `wallNow` is the wall clock for plan edit times and idle expiry.
 * With no `allowedOrigins`, every websocket upgrade is refused.
 * @param {{
 *   db: import("better-sqlite3").Database,
 *   port?: number,
 *   serveStatic?: boolean,
 *   host?: string,
 *   limits?: Partial<typeof LIMITS>,
 *   now?: () => number,
 *   wallNow?: () => number,
 *   verifyTurnstile?: import("./turnstile.js").TurnstileVerifier,
 *   turnstileSiteKey?: string,
 *   allowedOrigins?: string[],
 * }} opts
 */
export async function startServer({ db, port = 0, serveStatic = false, host = "127.0.0.1", limits: overrides = {}, now = () => performance.now(), wallNow = Date.now, verifyTurnstile = refuseAll, turnstileSiteKey = "", allowedOrigins = [] }) {
  const limits = { ...LIMITS, ...overrides };
  const app = createApp(db, limits, now, { serveStatic, verifyTurnstile, turnstileSiteKey });
  const httpServer = createServer(app);
  const hub = createRoomHub({ db, limits });
  const { wss, unauthCount } = attachUpgrades(httpServer, { db, limits, now, wallNow, hub, allowedOrigins: [...allowedOrigins] });
  const keepalive = setInterval(() => hub.sweepLiveness(), limits.pingIntervalMs);
  keepalive.unref();
  const idleSweep = setInterval(() => sweepSafely({ hub, db, now: wallNow(), limits }), limits.idleSweepMs);
  idleSweep.unref();

  return new Promise((resolve) => {
    httpServer.listen(port, host, () => {
      const addr = /** @type {import("node:net").AddressInfo} */ (httpServer.address());
      const reachHost = host === "0.0.0.0" ? "localhost" : host;
      resolve({
        url: `ws://${reachHost}:${addr.port}`,
        httpUrl: `http://${reachHost}:${addr.port}`,
        close: () => { clearInterval(keepalive); clearInterval(idleSweep); wss.close(); httpServer.close(); httpServer.closeAllConnections(); },
        cacheSize: hub.cacheSize,
        socketCount: hub.socketCount,
        unauthCount,
        hub,
      });
    });
  });
}
