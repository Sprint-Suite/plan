// @ts-check
/**
 * Productionise slice 6 — deploy. A liveness route for systemd/monitoring:
 * unauthed, cheap, always 200 when the service is up.
 */

import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEFAULT_CSP } from "../server/middleware/securityHeaders.js";
import { startTestServer } from "./helpers/plan-harness.js";

let db, server;
before(async () => { ({ db, server } = await startTestServer()); });
after(() => { server.close(); db.close(); });

test("GET /health is 200 { ok: true } with no auth", async () => {
  const res = await fetch(`${server.httpUrl}/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});

const read = (/** @type {string} */ f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
/** Only the directives Apache acts on: comment lines dropped. @param {string} f */
const active = (f) => read(f).split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
const proxyConf = active("deploy/sprintplan.uk-le-ssl.conf");
const vhostConf = active("deploy/sprintplan.uk.conf");

test("apache :443 vhost: /api/ proxied, X-Real-IP overwritten, no Suite endpoints", () => {
  assert.match(proxyConf, /^\s*ProxyPass\s+\/api\/\s+http:\/\/127\.0\.0\.1:3014\/api\/$/m);
  assert.match(proxyConf, /^\s*RequestHeader set X-Real-IP "%\{REMOTE_ADDR\}s"$/m);
  assert.match(proxyConf, /^\s*RewriteRule .*ws:\/\/127\.0\.0\.1:3014\//m);
  for (const gone of ["/auth/", "/auth-client/", "/rooms", "/api/heartbeat", "room="]) {
    assert.ok(!proxyConf.includes(gone), `the :443 vhost must not mention ${gone}`);
  }
});

test("apache :443 vhost: board and privacy rewrites, Turnstile in the CSP", () => {
  assertVhostBasics(proxyConf);
});

test("apache :443 vhost: www redirects to the bare domain", () => {
  assert.match(proxyConf, /^\s*ServerAlias www\.sprintplan\.uk$/m);
  assert.match(proxyConf, /RewriteCond %\{HTTP_HOST\} \^www\\\. \[NC\]\n\s*RewriteRule \^ https:\/\/sprintplan\.uk%\{REQUEST_URI\} \[R=301,L,NE\]/);
});

test("apache :80 vhost: answers for www and sends everything to https on the bare domain", () => {
  assert.match(vhostConf, /^\s*ServerAlias www\.sprintplan\.uk$/m);
  assert.match(vhostConf, /^\s*RewriteEngine On$/m);
  assert.doesNotMatch(vhostConf, /RewriteCond/, "the :80 redirect must be unconditional");
  assert.match(vhostConf, /^\s*RewriteRule \^ https:\/\/sprintplan\.uk%\{REQUEST_URI\} \[R=301,L,NE\]$/m);
});

/** @param {string} vhostConf */
function assertVhostBasics(vhostConf) {
  assert.match(vhostConf, /^\s*RewriteEngine On$/m);
  assert.match(vhostConf, /RewriteRule \^\/plan\/\[A-Za-z0-9_-\]\{22\}\$ \/board\.html \[L\]/);
  assert.match(vhostConf, /RewriteRule \^\/privacy\$ \/privacy\.html \[L\]/);
  const csps = vhostConf.match(/Content-Security-Policy "([^"]+)"/g) ?? [];
  assert.ok(csps.length >= 1);
  for (const line of csps) assert.ok(line.includes(`"${DEFAULT_CSP}"`), "vhost CSP must equal DEFAULT_CSP");
}

/** @param {Record<string, string>} env @returns {Promise<{ code: number | null, stderr: string }>} */
function runStart(env) {
  const dir = mkdtempSync(join(tmpdir(), "start-"));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["server/start.js"], {
      cwd: new URL("..", import.meta.url).pathname,
      env: { PATH: process.env.PATH ?? "", ROOMS_DB: join(dir, "plans.db"), PORT: "0", ...env },
    });
    let stderr = "";
    child.stderr.on("data", (d) => { stderr += d; });
    const timer = setTimeout(() => child.kill("SIGKILL"), 10000);
    child.on("close", (code) => { clearTimeout(timer); rmSync(dir, { recursive: true, force: true }); resolve({ code, stderr }); });
  });
}

test("start.js refuses to start without PUBLIC_ORIGIN", async () => {
  const { code, stderr } = await runStart({ NODE_ENV: "development", TURNSTILE_TEST_BYPASS: "1" });
  assert.equal(code, 1);
  assert.match(stderr, /PUBLIC_ORIGIN/);
});

test("start.js refuses the Turnstile bypass unless NODE_ENV is development or test", async () => {
  for (const extra of [{ NODE_ENV: "production" }, {}]) {
    const { code, stderr } = await runStart({ PUBLIC_ORIGIN: "https://sprintplan.uk", TURNSTILE_TEST_BYPASS: "1", ...extra });
    assert.equal(code, 1);
    assert.match(stderr, /TURNSTILE_TEST_BYPASS/);
  }
});

test("start.js names a missing Turnstile key", async () => {
  const { code, stderr } = await runStart({ NODE_ENV: "production", PUBLIC_ORIGIN: "https://sprintplan.uk" });
  assert.equal(code, 1);
  assert.match(stderr, /TURNSTILE_SITE_KEY/);
});
