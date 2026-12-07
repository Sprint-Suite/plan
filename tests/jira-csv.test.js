// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv } from "../public/js/csv.js";
import { readFileSync } from "node:fs";
import { readJiraTable, planFromJiraCsv, cleanTitle } from "../public/js/jira-csv.js";
import { validatePlan } from "../public/js/plan-io.js";

const REQUIRED = ["Summary", "Issue key", "Issue id", "Issue Type"];

/**
 * @param {string[]} header
 * @param {string[][]} rows
 */
function csvOf(header, rows) {
  const quote = (/** @type {string} */ c) => `"${c.replaceAll('"', '""')}"`;
  return [header, ...rows].map((r) => r.map(quote).join(",")).join("\n") + "\n";
}

/**
 * @param {string[]} header
 * @param {string[][]} rows
 */
function tableOf(header, rows) {
  const parsed = parseCsv(csvOf(header, rows));
  assert.equal(parsed.ok, true);
  const read = readJiraTable(parsed.ok ? parsed.rows : []);
  assert.equal(read.ok, true);
  if (!read.ok) throw new Error(read.reason);
  return read.table;
}

test("missing required column", () => {
  const r = readJiraTable([["Summary", "Issue key", "Issue Type"], ["a", "K-1", "Story"]]);
  assert.deepEqual(r, { ok: false, reason: "this isn't a Jira CSV export" });
});

test("no rows at all is not a Jira export", () => {
  assert.deepEqual(readJiraTable([]), { ok: false, reason: "this isn't a Jira CSV export" });
});

test("finds custom fields under either name", () => {
  const header = [...REQUIRED, "Custom field (Story Points)", "Story point estimate", "Custom field (Rank)"];
  const [t] = tableOf(header, [["A", "K-1", "1", "Story", "3", "5", "0|abc"]]).tickets;
  assert.deepEqual(t.points, ["3", "5"]);
  assert.equal(t.rank, "0|abc");
  const bare = tableOf([...REQUIRED, "Story Points"], [["A", "K-1", "1", "Story", "8"]]);
  assert.deepEqual(bare.tickets[0].points, ["8", ""]);
});

test("reads every repeated column", () => {
  const header = [...REQUIRED, "Outward issue link (Blocks)", "Outward issue link (Blocks)", "Inward issue link (Blocks)"];
  const [t] = tableOf(header, [["A", "K-1", "1", "Story", "K-2", "", "K-3"]]).tickets;
  assert.deepEqual(t.blocksOut, ["K-2"]);
  assert.deepEqual(t.blocksIn, ["K-3"]);
  const both = tableOf(header, [["A", "K-1", "1", "Story", "K-2", "K-4", ""]]).tickets[0];
  assert.deepEqual(both.blocksOut, ["K-2", "K-4"]);
});

test("short rows pad, long rows truncate", () => {
  const text = "Summary,Issue key,Issue id,Issue Type,Parent\nA,K-1,1,Story\nB,K-2,2,Story,9,extra,more\n";
  const parsed = parseCsv(text);
  const r = readJiraTable(parsed.ok ? parsed.rows : []);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.table.tickets[0].parentId, "");
  assert.equal(r.table.tickets[1].parentId, "9");
  assert.deepEqual(Object.keys(r.table.tickets[1]).sort(), Object.keys(r.table.tickets[0]).sort());
});

test("done from Status category", () => {
  const header = [...REQUIRED, "Status category"];
  const t = tableOf(header, [
    ["A", "K-1", "1", "Story", "Done"],
    ["B", "K-2", "2", "Story", "In Progress"],
    ["C", "K-3", "3", "Story", "done"],
  ]).tickets;
  assert.deepEqual(t.map((x) => x.done), [true, false, false]);
});

test("incomplete and duplicate rows are counted, first wins", () => {
  const table = tableOf(REQUIRED, [
    ["A", "K-1", "1", "Story"],
    ["", "K-2", "2", "Story"],
    ["B", "K-1", "3", "Story"],
    ["C", "K-4", "1", "Story"],
    ["D", "K-5", "5", "Story"],
  ]);
  assert.deepEqual(table.skipped, { incomplete: 1, duplicates: 2 });
  assert.deepEqual(table.tickets.map((t) => t.summary), ["A", "D"]);
  assert.deepEqual(table.tickets.map((t) => t.order), [0, 1]);
});

test("lists missing optional columns", () => {
  assert.deepEqual(tableOf(REQUIRED, []).missing, ["Parent", "Status category", "points", "Rank"]);
  const full = tableOf([...REQUIRED, "Parent", "Status category", "Story point estimate", "Rank"], []);
  assert.deepEqual(full.missing, []);
});

const FULL = [...REQUIRED, "Parent", "Status category", "Story Points", "Story point estimate", "Rank",
  "Outward issue link (Blocks)", "Inward issue link (Blocks)"];

/**
 * One row of FULL columns from named fields.
 * @param {Record<string, string>} f
 */
function row(f) {
  return FULL.map((h) => f[h] ?? "");
}

/**
 * @param {string[][]} rows
 */
function importOf(rows) {
  const r = planFromJiraCsv(csvOf(FULL, rows), "2026-12-14");
  if (!r.ok) throw new Error(r.reason);
  return r;
}

/** @param {string} key @param {string} id @param {string} type @param {Record<string, string>} [more] */
const t = (key, id, type, more = {}) => row({ Summary: `S ${key}`, "Issue key": key, "Issue id": id, "Issue Type": type, ...more });

const fixtureText = readFileSync(new URL("./fixtures/jira-cloud-pi-filter.csv", import.meta.url), "utf8");

test("fixture totals", () => {
  const r = planFromJiraCsv(fixtureText, "2026-12-14");
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const { report } = r;
  assert.equal(report.epics, 5);
  assert.equal(report.stories, 38);
  assert.equal(report.deps, 3);
  assert.equal(report.skipped.subtasks, 2);
  assert.equal(report.noEpic.parentNotInExport, 6);
  assert.equal(report.points.defaulted, 0);
  assert.equal(report.linksDropped, 1);
  assert.equal(validatePlan(r.plan).ok, true);
});

/** @param {any} plan @param {string} key */
const storyByKey = (plan, key) => Object.values(plan.stories).find((s) => s.title.startsWith(`${key} `));

test("fixture: 3 dependencies, de-duplicated", () => {
  const r = planFromJiraCsv(fixtureText, "2026-12-14");
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const keyOf = (/** @type {string} */ id) => r.plan.stories[id].title.split(" ")[0];
  const pairs = r.plan.deps.map((/** @type {any} */ d) => `${keyOf(d.blockerId)}>${keyOf(d.blockedId)}`);
  assert.deepEqual(new Set(pairs), new Set(["NOVA-106>NOVA-107", "NOVA-106>NOVA-108", "NOVA-111>NOVA-112"]));
  assert.equal(pairs.length, 3);
});

test("fixture: stories under the right epic", () => {
  const r = planFromJiraCsv(fixtureText, "2026-12-14");
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const table = tableFrom(fixtureText);
  const epic = Object.values(r.plan.epics).find((e) => e.title === "Self-serve onboarding");
  const children = table.tickets.filter((x) => x.parentId === table.tickets.find((e) => e.key === "NOVA-101")?.id);
  assert.ok(children.length > 0);
  for (const c of children) assert.equal(storyByKey(r.plan, c.key)?.epicId, epic?.id);
});

/** @param {string} text */
function tableFrom(text) {
  const parsed = parseCsv(text);
  if (!parsed.ok) throw new Error(parsed.reason);
  const read = readJiraTable(parsed.rows);
  if (!read.ok) throw new Error(read.reason);
  return read.table;
}

test("title carries the key", () => {
  const r = planFromJiraCsv(fixtureText, "2026-12-14");
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const s = storyByKey(r.plan, "NOVA-106");
  assert.ok(s.title.startsWith("NOVA-106 "));
  assert.equal(s.summary, "");
});

test("estimate-only points", () => {
  const r = importOf([t("A-1", "1", "Story", { "Story point estimate": "3.0" })]);
  assert.equal(Object.values(r.plan.stories)[0].points, 3);
});

test("points rules", () => {
  const rounded = importOf([t("A-1", "1", "Story", { "Story Points": "2.5" })]);
  assert.equal(Object.values(rounded.plan.stories)[0].points, 3);
  assert.equal(rounded.report.points.rounded, 1);
  const bad = ["", "0.0", "-2", "abc", "1e309"].map((v, i) => t(`B-${i}`, `${10 + i}`, "Story", { "Story Points": v }));
  const r = importOf(bad);
  assert.equal(r.report.points.defaulted, 5);
  assert.ok(Object.values(r.plan.stories).every((s) => s.points === 1));
});

test("skipped Done epic is still created when a story names it", () => {
  const done = { "Status category": "Done" };
  const used = importOf([t("E-1", "1", "Epic", done), t("A-1", "2", "Story", { Parent: "1" })]);
  assert.equal(used.report.epics, 1);
  assert.equal(used.report.skipped.done, 0);
  const unused = importOf([t("E-1", "1", "Epic", done), t("A-1", "2", "Story")]);
  assert.equal(unused.report.epics, 0);
  assert.equal(unused.report.skipped.done, 1);
});

test("Initiative above an in-file epic", () => {
  const r = importOf([t("I-1", "1", "Initiative"), t("E-1", "2", "Epic", { Parent: "1" }), t("A-1", "3", "Story", { Parent: "2" })]);
  assert.equal(r.report.skipped.aboveEpic, 1);
  assert.equal(r.report.epics, 1);
  assert.equal(r.report.stories, 1);
});

test("ambiguous parents", () => {
  const r = importOf([
    t("A-1", "1", "Story"), t("A-2", "2", "Story", { Parent: "1" }),
    t("F-1", "3", "Feature"), t("A-3", "4", "Story", { Parent: "3" }),
  ]);
  assert.equal(r.report.noEpic.parentNotEpic, 2);
  assert.equal(r.report.skipped.subtasks, 0);
  assert.equal(r.report.stories, 4);
  assert.ok(Object.values(r.plan.stories).every((s) => s.epicId === null));
});

test("Relates links ignored", () => {
  const r = planFromJiraCsv(fixtureText, "2026-12-14");
  assert.equal(r.ok, true);
  if (!r.ok) return;
  const id = (/** @type {string} */ k) => storyByKey(r.plan, k).id;
  const hit = r.plan.deps.some((/** @type {any} */ d) => [d.blockerId, d.blockedId].includes(id("NOVA-114")));
  assert.equal(hit, false);
});

test("rank order", () => {
  const r = importOf([
    t("A-1", "1", "Story", { Rank: "0|z" }), t("A-2", "2", "Story"),
    t("A-3", "3", "Story", { Rank: "0|a" }),
  ]);
  const titles = r.plan.backlog.map((/** @type {string} */ id) => r.plan.stories[id].title.split(" ")[0]);
  assert.deepEqual(titles, ["A-3", "A-1", "A-2"]);
});

test("empty import", () => {
  const r = planFromJiraCsv(csvOf(FULL, [t("S-1", "1", "Sub-task")]), "2026-12-14");
  assert.deepEqual(r, { ok: false, reason: "that Jira export has no tickets to import" });
});

test("cleanTitle strips hidden characters", () => {
  assert.deepEqual(cleanTitle("a​b‮c\u0007"), { text: "abc", cleaned: true, shortened: false });
});

test("cleanTitle whitespace", () => {
  assert.deepEqual(cleanTitle("  a\n\tb  "), { text: "a b", cleaned: false, shortened: false });
});

test("cleanTitle caps at 200 code points", () => {
  const r = cleanTitle("😀".repeat(250));
  assert.equal(Array.from(r.text).length, 200);
  assert.ok(r.text.endsWith("…"));
  assert.equal(r.shortened, true);
});

test("import counts cleaned and shortened", () => {
  const csv = csvOf(REQUIRED, [
    ["zero​width", "K-1", "1", "Story"],
    ["x".repeat(300), "K-2", "2", "Story"],
  ]);
  const r = planFromJiraCsv(csv, "2026-01-05");
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(r.report.text, { cleaned: 1, shortened: 1 });
  for (const s of Object.values(r.plan.stories)) assert.ok(Array.from(s.title).length <= 200);
});

test("invisible-only summary is incomplete", () => {
  const table = tableOf(REQUIRED, [["​​", "K-1", "1", "Story"], ["ok", "K-2", "2", "Story"]]);
  assert.equal(table.skipped.incomplete, 1);
  assert.equal(table.tickets.length, 1);
});

test("a title cut only by its key prefix is counted once", () => {
  const csv = csvOf(REQUIRED, [["x".repeat(199), "K-1", "1", "Story"]]);
  const r = planFromJiraCsv(csv, "2026-01-05");
  assert.equal(r.ok && r.report.text.shortened, 1);
});

test("a hidden-character issue key yields a clean title, counted once", () => {
  const csv = csvOf(REQUIRED, [["Fix\u0007", "K‮-\n1", "1", "Story"]]);
  const r = planFromJiraCsv(csv, "2026-01-05");
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(Object.values(r.plan.stories).map((s) => s.title), ["K- 1 Fix"]);
  assert.equal(r.report.text.cleaned, 1);
});

test("an empty bare points column does not hide the populated prefixed one", () => {
  const header = [...REQUIRED, "Story Points", "Custom field (Story Points)", "Rank", "Custom field (Rank)"];
  const [t] = tableOf(header, [["A", "K-1", "1", "Story", "", "5", "", "0|abc"]]).tickets;
  assert.deepEqual(t.points, ["5", ""]);
  assert.equal(t.rank, "0|abc");
  const r = planFromJiraCsv(csvOf(header, [["A", "K-1", "1", "Story", "", "5", "", "0|b"]]), "2026-01-05");
  assert.equal(r.ok && r.report.points.defaulted, 0);
});

test("a Blocks link naming a hidden-character key still makes the dependency", () => {
  const header = [...REQUIRED, "Outward issue link (Blocks)"];
  const csv = csvOf(header, [["Fix", "K‮-\n1", "1", "Story", ""], ["Other", "K-2", "2", "Story", "K‮-\n1"]]);
  const r = planFromJiraCsv(csv, "2026-01-05");
  assert.equal(r.ok && r.plan.deps.length, 1);
  assert.equal(r.ok && r.report.linksDropped, 0);
});
