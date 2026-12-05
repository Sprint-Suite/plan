// @ts-check
/**
 * LOCAL DEV ONLY: serves the static app and the plan socket on port 3014 with
 * one seeded plan, in an in-memory db that is fresh each run. Not a production
 * entrypoint (systemd uses server/start.js). Prints the plan's team link.
 */

import { openDb, createPlan } from "./db.js";
import { newPlanId, newSecret, hashSecret } from "./secrets.js";
import { startServer } from "./server.js";
import { createInitialState } from "../public/js/store.js";

const PORT = 3014;
const db = openDb(":memory:");
const planId = newPlanId();
const teamSecret = newSecret();
createPlan(db, { id: planId, teamSecret, facilitatorHash: hashSecret(newSecret()), doc: createInitialState("2026-01-05"), now: Date.now() });
const server = await startServer({
  db,
  port: PORT,
  serveStatic: true,
  // Bind all interfaces so a Windows browser can reach the WSL2 dev server.
  host: "0.0.0.0",
  allowedOrigins: [`http://localhost:${PORT}`],
});
console.log(`DEV plan service on ${server.httpUrl}`);
console.log(`  team link: ${server.httpUrl}/plan/${planId}#t=${teamSecret}`);

for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => { server.close(); db.close(); process.exit(0); });
}
