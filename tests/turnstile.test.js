// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { createTurnstileVerifier, readTurnstileConfig } from "../server/turnstile.js";

const verifier = (/** @type {any} */ fetchImpl) =>
  createTurnstileVerifier({ secret: "s", expectedHostname: "sprintplan.uk", fetchImpl, timeoutMs: 50 });
const reply = (/** @type {any} */ body, status = 200) => async () => ({ ok: status >= 200 && status < 300, json: async () => body });

test("success for the expected hostname passes", async () => {
  assert.deepEqual(await verifier(reply({ success: true, hostname: "sprintplan.uk" }))("t", "1.1.1.1"), { ok: true });
});

test("hostname mismatch and non-boolean success are rejected", async () => {
  assert.deepEqual(await verifier(reply({ success: true, hostname: "evil.example" }))("t", "ip"), { ok: false, reason: "rejected" });
  assert.deepEqual(await verifier(reply({ success: "true", hostname: "sprintplan.uk" }))("t", "ip"), { ok: false, reason: "rejected" });
  assert.deepEqual(await verifier(reply({ success: false }))("t", "ip"), { ok: false, reason: "rejected" });
});

test("non-2xx, throws, timeouts and non-object JSON are unavailable", async () => {
  const unavailable = { ok: false, reason: "unavailable" };
  assert.deepEqual(await verifier(reply({}, 500))("t", "ip"), unavailable);
  assert.deepEqual(await verifier(async () => { throw new Error("net"); })("t", "ip"), unavailable);
  // AbortSignal.timeout does not keep the loop alive, so hold it open while waiting.
  const hang = (/** @type {any} */ _u, /** @type {any} */ init) => new Promise((_r, rej) => {
    const keep = setTimeout(() => {}, 1000);
    init.signal.addEventListener("abort", () => { clearTimeout(keep); rej(new Error("aborted")); });
  });
  assert.deepEqual(await verifier(hang)("t", "ip"), unavailable);
  assert.deepEqual(await verifier(reply("text"))("t", "ip"), unavailable);
  assert.deepEqual(await verifier(reply(null))("t", "ip"), unavailable);
});

test("readTurnstileConfig names the missing key and defaults the hostname", () => {
  assert.throws(() => readTurnstileConfig({ TURNSTILE_SECRET_KEY: "x" }), /TURNSTILE_SITE_KEY/);
  assert.throws(() => readTurnstileConfig({ TURNSTILE_SITE_KEY: "x" }), /TURNSTILE_SECRET_KEY/);
  assert.deepEqual(readTurnstileConfig({ TURNSTILE_SITE_KEY: "a", TURNSTILE_SECRET_KEY: "b" }),
    { siteKey: "a", secret: "b", expectedHostname: "sprintplan.uk" });
});
