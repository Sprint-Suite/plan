// @ts-check
// Child-process plan server for crash-survival tests: a crash must not take the
// test runner down with it. Prints its port and the seeded plans as one JSON
// line on stdout.
import { startTestServer, seedPlan } from "../helpers/plan-harness.js";

const { db, httpUrl } = await startTestServer();
const plan = seedPlan(db);
// A plan whose stored document is corrupt, so loading it throws at admission.
const corrupt = seedPlan(db);
db.prepare("UPDATE plans SET plan_json = '{' WHERE id = ?").run(corrupt.planId);
console.log(`READY ${JSON.stringify({ port: Number(new URL(httpUrl).port), plan, corrupt })}`);
