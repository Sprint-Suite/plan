// @ts-check
/** Anonymous plan creation: POST /api/plans (Turnstile-checked) and GET /api/config. */

import express from "express";
import { createPlan, addParticipant, countPlans } from "./db.js";
import { newSecret, newPlanId, hashSecret } from "./secrets.js";
import { createWindowLimiter } from "./limits.js";
import { clientAddress } from "./client-address.js";
import { createInitialState } from "../public/js/store.js";
import { validatePlan, migratePlan } from "../public/js/plan-io.js";
import { nextMonday } from "../public/js/date.js";

const HOUR_MS = 60 * 60 * 1000;
const MAX_TOKEN_LENGTH = 2048;

/** @param {unknown} v @param {number} max @returns {string | null} trimmed text, or null if unusable */
function cleanText(v, max) {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t !== "" && t.length <= max ? t : null;
}

/** @param {any} body @param {any} limits */
function readBody(body, limits) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const planName = cleanText(body.planName, limits.maxPlanNameLength);
  const yourName = cleanText(body.yourName, limits.maxNameLength);
  const token = body.turnstileToken;
  const tokenOk = typeof token === "string" && token !== "" && token.length <= MAX_TOKEN_LENGTH;
  const plan = body.plan;
  const planOk = plan === undefined || (plan !== null && typeof plan === "object" && !Array.isArray(plan));
  if (planName === null || yourName === null || !tokenOk || !planOk) return null;
  return { planName, yourName, turnstileToken: token, plan };
}

/**
 * The starting document: an imported plan (migrated, validated) or a blank
 * board anchored at the next Monday. The plan name becomes the title.
 * @param {any} plan @param {string} planName @param {number} nowMs
 */
export function initialDoc(plan, planName, nowMs) {
  let doc;
  if (plan === undefined) {
    doc = createInitialState(nextMonday(new Date(nowMs).toISOString().slice(0, 10)));
  } else {
    const m = migratePlan(plan);
    const v = m.ok ? validatePlan(m.plan) : m;
    if (!v.ok) return v;
    doc = { ...v.plan, lastReturnedStoryIds: [] };
  }
  return { ok: /** @type {const} */ (true), plan: { ...doc, meta: { ...doc.meta, title: planName } } };
}

/**
 * @param {any} app
 * @param {{ db: any, limits: any, verifyTurnstile: import("./turnstile.js").TurnstileVerifier, siteKey: string, now: () => number }} deps
 */
export function mountCreatePlan(app, { db, limits, verifyTurnstile, siteKey, now }) {
  const perAddress = createWindowLimiter({ max: limits.createPerAddressPerHour, windowMs: HOUR_MS, now });
  const global = createWindowLimiter({ max: limits.createGlobalPerHour, windowMs: HOUR_MS, now });
  let verifying = 0;

  app.get("/api/config", (/** @type {any} */ _req, /** @type {any} */ res) => res.json({ turnstileSiteKey: siteKey }));

  /** Runs the verifier under the concurrency ceiling; a throw counts as unavailable. */
  const verify = async (/** @type {string} */ token, /** @type {string} */ address) => {
    verifying++;
    try {
      return await verifyTurnstile(token, address);
    } catch {
      return /** @type {import("./turnstile.js").TurnstileResult} */ ({ ok: false, reason: "unavailable" });
    } finally {
      verifying--;
    }
  };

  /** @type {(req: any, res: any) => Promise<any>} */
  const handle = async (req, res) => {
    const input = readBody(req.body, limits);
    if (!input) return res.status(400).json({ error: "invalid_request" });
    const address = clientAddress(req);
    if (!perAddress.check(address) || !global.check("all")) return res.status(429).json({ error: "rate_limited" });
    if (countPlans(db) >= limits.maxLivePlans) return res.status(503).json({ error: "at_capacity" });
    if (verifying >= limits.maxConcurrentTurnstile) return res.status(503).json({ error: "busy" });

    const verdict = await verify(input.turnstileToken, address);
    if (!verdict.ok) {
      return verdict.reason === "rejected"
        ? res.status(403).json({ error: "turnstile_rejected" })
        : res.status(503).json({ error: "turnstile_unavailable" });
    }
    const doc = initialDoc(input.plan, input.planName, Date.now());
    if (!doc.ok) return res.status(400).json({ error: "invalid_plan" });
    if (Buffer.byteLength(JSON.stringify(doc.plan), "utf8") > limits.maxDocBytes) return res.status(413).json({ error: "too_large" });

    const created = store(db, limits, input.yourName, doc.plan);
    perAddress.record(address);
    global.record("all");
    return res.status(201).json(created);
  };

  /** Any throw becomes a bare 500; the error is logged by name only, never its message. */
  const guarded = (/** @type {any} */ req, /** @type {any} */ res) => handle(req, res).catch((/** @type {any} */ e) => {
    console.error("plan creation failed:", e?.name ?? "Error");
    if (!res.headersSent) res.status(500).json({ error: "internal" });
  });

  app.post("/api/plans", express.json({ limit: limits.maxCreateBodyBytes }), guarded, bodyErrors);
}

/** Persist the plan and its facilitator atomically; returns the secrets once. */
function store(/** @type {any} */ db, /** @type {any} */ limits, /** @type {string} */ yourName, /** @type {any} */ doc) {
  const planId = newPlanId();
  const teamSecret = newSecret();
  const facilitatorSecret = newSecret();
  const participantToken = newSecret();
  const now = Date.now();
  db.transaction(() => {
    createPlan(db, { id: planId, teamSecret, facilitatorHash: hashSecret(facilitatorSecret), doc, now });
    addParticipant(db, {
      planId, tokenHash: hashSecret(participantToken), name: yourName, isFacilitator: true, now,
      max: limits.maxParticipantsPerPlan,
    });
  })();
  return { planId, teamSecret, facilitatorSecret, participantToken };
}

/** Body-parser failures become JSON errors that never echo the body. */
function bodyErrors(/** @type {any} */ err, /** @type {any} */ _req, /** @type {any} */ res, /** @type {any} */ next) {
  if (err?.type === "entity.too.large") return res.status(413).json({ error: "too_large" });
  if (err?.type === "entity.parse.failed") return res.status(400).json({ error: "invalid_request" });
  return next(err);
}
