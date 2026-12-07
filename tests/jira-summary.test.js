// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { planFromJiraCsv } from "../public/js/jira-csv.js";
import { summaryLines } from "../public/js/jira-summary.js";

const NONE = {
  skipped: { subtasks: 0, done: 0, incomplete: 0, duplicates: 0, aboveEpic: 0 },
  noEpic: { parentNotInExport: 0, parentNotEpic: 0 },
  points: { defaulted: 0, rounded: 0 },
  linksDropped: 0,
  missing: [],
  text: { cleaned: 0, shortened: 0 },
};

test("summarises the PI filter fixture", () => {
  const csv = readFileSync(new URL("./fixtures/jira-cloud-pi-filter.csv", import.meta.url), "utf8");
  const r = planFromJiraCsv(csv, "2026-01-05");
  assert.equal(r.ok, true);
  assert.deepEqual(summaryLines(r.ok ? r.report : /** @type {any} */ (null)), [
    "Jira: 5 epics · 38 stories · 3 dependencies",
    "Skipped 2 sub-tasks · 1 link to tickets outside the import dropped · 6 stories' parent wasn't in the export, so no epic. Include epics in the filter",
  ]);
});

test("a clean singular report is one line", () => {
  assert.deepEqual(summaryLines({ ...NONE, epics: 1, stories: 1, deps: 0 }), ["Jira: 1 epic · 1 story · 0 dependencies"]);
});

test("every item reads in order, singular and plural", () => {
  const one = summaryLines({
    epics: 1, stories: 1, deps: 1,
    skipped: { subtasks: 1, done: 1, incomplete: 1, duplicates: 1, aboveEpic: 1 },
    noEpic: { parentNotInExport: 1, parentNotEpic: 1 },
    points: { defaulted: 1, rounded: 1 },
    text: { cleaned: 1, shortened: 1 },
    linksDropped: 1,
    missing: ["Parent", "Status category", "points", "Rank"],
  });
  assert.equal(one[1], [
    "Skipped 1 sub-task", "Skipped 1 done", "Skipped 1 incomplete row", "Skipped 1 duplicate",
    "Skipped 1 ticket above epic level", "1 story had no points, set to 1", "1 point value rounded up",
    "1 title had hidden characters removed", "1 title shortened to 200 characters",
    "1 link to tickets outside the import dropped",
    "1 story's parent wasn't in the export, so no epic. Include epics in the filter",
    "1 story under a parent that isn't an epic",
    "no Parent column, stories have no epic", "no Status category column, Done tickets not filtered",
    "no points column, all stories set to 1", "no Rank column, file order kept",
  ].join(" · "));
  const many = summaryLines({ ...NONE, epics: 2, stories: 2, deps: 2, points: { defaulted: 2, rounded: 2 }, noEpic: { parentNotInExport: 2, parentNotEpic: 2 }, linksDropped: 2, skipped: { ...NONE.skipped, aboveEpic: 2, incomplete: 2, duplicates: 2 } });
  assert.match(many[1], /Skipped 2 incomplete rows · Skipped 2 duplicates · Skipped 2 tickets above epic level · 2 stories had no points, set to 1 · 2 point values rounded up · 2 links to .* · 2 stories' parent wasn't .* · 2 stories under a parent/);
});

test("summaryLines reports cleaned and shortened titles", () => {
  const lines = summaryLines({ ...NONE, epics: 0, stories: 0, deps: 0, text: { cleaned: 1, shortened: 1 } });
  assert.equal(lines[1], "1 title had hidden characters removed · 1 title shortened to 200 characters");
});
