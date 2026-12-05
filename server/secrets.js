// @ts-check
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** A 32-byte secret, 43 chars of base64url. */
export const newSecret = () => randomBytes(32).toString("base64url");

/** A 16-byte plan id, 22 chars of base64url. */
export const newPlanId = () => randomBytes(16).toString("base64url");

/** @param {string} s */
export const hashSecret = (s) => createHash("sha256").update(s).digest("hex");

/**
 * Constant-time check of a presented secret against its stored SHA-256 hex.
 * @param {unknown} s @param {string} hash
 */
export function matchesHash(s, hash) {
  if (typeof s !== "string") return false;
  const a = Buffer.from(hashSecret(s), "hex");
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
