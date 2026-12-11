// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { createInitialState } from "../public/js/store.js";
import { exportPlan } from "../public/js/plan-io.js";
import { readFileSync } from "node:fs";
import { createBoardFileReader, readBoardFile, savedBoardFromStorage, savedBoardFromFile, createErrorMessage, enterPlanUrl, fileZoneLabel } from "../public/js/splash.js";

const plan = createInitialState("2026-01-05");

test("reads the old localStorage envelope", () => {
  const raw = JSON.stringify({ savedAt: "2026-01-01T00:00:00Z", plan });
  const r = savedBoardFromStorage(raw);
  assert.equal(r.ok, true);
  assert.deepEqual(r.ok && r.plan, plan);
});

test("rejects a malformed localStorage save", () => {
  assert.deepEqual(savedBoardFromStorage(null), { ok: false });
  assert.deepEqual(savedBoardFromStorage("{not json"), { ok: false });
  assert.deepEqual(savedBoardFromStorage("[1,2]"), { ok: false });
  assert.deepEqual(savedBoardFromStorage(JSON.stringify({ savedAt: "x", plan: { stories: 5 } })), { ok: false });
});

test("reads a downloaded board file", () => {
  const r = savedBoardFromFile(exportPlan(plan, "2026-01-01T00:00:00Z"));
  assert.equal(r.ok, true);
});

test("rejects a foreign JSON file with a reason", () => {
  const r = savedBoardFromFile({ hello: "world" });
  assert.equal(r.ok, false);
  assert.match(r.ok ? "" : r.reason, /sprintplan/);
});

test("maps creation errors to the specified messages", () => {
  assert.equal(createErrorMessage(403, "turnstile_rejected", false), "The security check failed. Please try again.");
  assert.equal(createErrorMessage(429, "rate_limited", false), "Too many plans created from here. Try again later.");
  assert.equal(createErrorMessage(503, "busy", false), "Plan creation is busy. Try again in a minute.");
  assert.match(createErrorMessage(413, "too_large", true), /too large/);
  assert.match(createErrorMessage(400, "invalid_plan", true), /valid board/);
});

const CREATED = { planId: "AbCdEfGhIjKlMnOpQrStUv", teamSecret: "t".repeat(43), facilitatorSecret: "f".repeat(43), participantToken: "p".repeat(43) };

test("after creation the splash always goes to the plan with the Facilitator secret in the fragment", () => {
  const url = `/plan/${CREATED.planId}#f=${CREATED.facilitatorSecret}`;
  const throwing = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); }, removeItem() { throw new Error("blocked"); } };
  assert.equal(enterPlanUrl(CREATED, "Dana", { local: throwing, tab: throwing }), url);
  assert.equal(enterPlanUrl(CREATED, "Dana", { local: null, tab: null }), url);
  const m = new Map();
  const mem = { getItem: (/** @type {string} */ k) => m.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => { m.set(k, v); }, removeItem: (/** @type {string} */ k) => { m.delete(k); } };
  assert.equal(enterPlanUrl(CREATED, "Dana", { local: mem, tab: mem }), url);
  assert.equal(m.get(`sprintplan:pt:${CREATED.planId}`), CREATED.participantToken);
  assert.equal(m.get("sprintplan:name"), "Dana");
  assert.deepEqual(JSON.parse(m.get(`sprintplan:new:${CREATED.planId}`)), { facilitatorSecret: CREATED.facilitatorSecret, teamSecret: CREATED.teamSecret });
});

test("file zone shows 'No file chosen' and no Remove when nothing is chosen", () => {
  assert.deepEqual(fileZoneLabel(null), { text: "No file chosen", canRemove: false });
  assert.deepEqual(fileZoneLabel(""), { text: "No file chosen", canRemove: false });
});

test("file zone shows the chosen file's name with Remove", () => {
  assert.deepEqual(fileZoneLabel("board.json"), { text: "board.json", canRemove: true });
});

test("stale read is discarded", async () => {
  /** @type {Array<(v: any) => void>} */
  const resolvers = [];
  const reader = createBoardFileReader(() => new Promise((res) => resolvers.push(res)));
  const a = reader.select({ name: "a.csv" });
  const b = reader.select({ name: "b.csv" });
  resolvers[0]({ plan: "a" });
  assert.deepEqual(await a, { stale: true });
  assert.equal(reader.current(), b);
  resolvers[1]({ plan: "b" });
  assert.deepEqual(await b, { plan: "b" });
});

test("reader is busy while pending and clears on select(null)", async () => {
  /** @type {Array<(v: any) => void>} */
  const resolvers = [];
  const reader = createBoardFileReader(() => new Promise((res) => resolvers.push(res)));
  assert.equal(reader.busy(), false);
  const p = reader.select({ name: "a.csv" });
  assert.equal(reader.busy(), true);
  resolvers[0]({ plan: "a" });
  await p;
  assert.equal(reader.busy(), false);
  reader.select({ name: "b.csv" });
  assert.equal(reader.busy(), true);
  assert.equal(reader.select(null), null);
  assert.equal(reader.busy(), false);
  assert.equal(reader.current(), null);
});

test("readBoardFile routes by extension", async () => {
  const csv = readFileSync(new URL("./fixtures/jira-cloud-pi-filter.csv", import.meta.url), "utf8");
  const c = await readBoardFile({ name: "PI.CSV", text: async () => csv }, "2026-01-05");
  assert.ok(c.plan);
  assert.equal(c.summary?.[0], "Jira: 5 epics · 38 stories · 3 dependencies");
  const json = JSON.stringify(exportPlan(plan, "2026-01-01T00:00:00Z"));
  const j = await readBoardFile({ name: "board.json", text: async () => json }, "2026-01-05");
  assert.ok(j.plan);
  assert.equal(j.summary, undefined);
});

test("readBoardFile keeps the file error copy", async () => {
  const bad = await readBoardFile({ name: "x.json", text: async () => "{nope" }, "2026-01-05");
  assert.deepEqual(bad, { error: "That file isn't valid JSON." });
  const foreign = await readBoardFile({ name: "x.json", text: async () => "{}" }, "2026-01-05");
  assert.match(foreign.error ?? "", /^That file can't be used: .*\.$/);
  const csv = await readBoardFile({ name: "x.csv", text: async () => "nothing" }, "2026-01-05");
  assert.match(csv.error ?? "", /^That file can't be used: .*\.$/);
});

test("readBoardFile refuses a file over the size limit without reading it", async () => {
  const file = { name: "big.csv", size: 10 * 1024 * 1024 + 1, text: () => assert.fail("must not read") };
  assert.deepEqual(await readBoardFile(file, "2026-01-05"), { error: "That file is too large. The limit is 10 MB." });
});

test("readBoardFile reports an unreadable file", async () => {
  const file = { name: "x.csv", text: () => Promise.reject(new Error("denied")) };
  assert.deepEqual(await readBoardFile(file, "2026-01-05"), { error: "That file couldn't be read." });
});

test("a rejected read clears busy and resolves to the error", async () => {
  const reader = createBoardFileReader(() => Promise.reject(new Error("boom")));
  const p = reader.select({ name: "a.csv" });
  assert.equal(reader.busy(), true);
  assert.deepEqual(await p, { error: "That file couldn't be read." });
  assert.equal(reader.busy(), false);
  assert.deepEqual(await reader.current(), { error: "That file couldn't be read." });
});

test("readBoardFile words an empty Jira import exactly", async () => {
  const csv = 'Summary,Issue key,Issue id,Issue Type\n"s","K-1","1","Sub-task"\n';
  const r = await readBoardFile({ name: "x.csv", text: async () => csv }, "2026-01-05");
  assert.deepEqual(r, { error: "That Jira export has no tickets to import." });
});
