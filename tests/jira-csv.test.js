// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv } from "../public/js/csv.js";
import { readJiraTable } from "../public/js/jira-csv.js";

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
