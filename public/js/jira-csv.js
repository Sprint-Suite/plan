// @ts-check
/** Reads a parsed Jira Cloud CSV into tickets, and maps those tickets onto a Sprintplan plan. */

import { parseCsv } from "./csv.js";
import { createInitialState } from "./store.js";
import { newId } from "./ids.js";
import { PALETTE } from "./epic-palette.js";
import { validatePlan } from "./plan-io.js";

const NOT_JIRA = "this isn't a Jira CSV export";
const TITLE_MAX = 200;
// C0/C1 controls, zero-width and direction-override characters (spec "Cleaning imported text").
const HIDDEN = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\u061C\uFEFF]/g;
const REQUIRED = ["Summary", "Issue key", "Issue id", "Issue Type"];

/**
 * @typedef {{
 *   key: string, id: string, type: string, summary: string, parentId: string,
 *   cleaned: boolean, shortened: boolean, done: boolean, points: string[], rank: string,
 *   blocksOut: string[], blocksIn: string[], order: number
 * }} Ticket
 * @typedef {{ tickets: Ticket[], missing: string[], skipped: { incomplete: number, duplicates: number } }} JiraTable
 */

/**
 * Cuts text over TITLE_MAX code points to TITLE_MAX - 1 plus an ellipsis.
 * @param {string} text
 */
function capTitle(text) {
  const chars = Array.from(text);
  if (chars.length <= TITLE_MAX) return { text, shortened: false };
  return { text: chars.slice(0, TITLE_MAX - 1).join("") + "\u2026", shortened: true };
}

/**
 * Removes hidden characters, normalises whitespace and caps the length of imported text.
 * @param {string} raw
 */
export function cleanTitle(raw) {
  const spaced = raw.replace(/[\r\n\t]/g, " ");
  const visible = spaced.replace(HIDDEN, "");
  const capped = capTitle(visible.replace(/\s+/g, " ").trim());
  return { text: capped.text, cleaned: visible !== spaced, shortened: capped.shortened };
}

/** Header name -> every column index carrying it (Jira repeats headers). @param {string[]} header */
function indexHeader(header) {
  /** @type {Map<string, number[]>} */
  const map = new Map();
  header.forEach((name, i) => {
    const cols = map.get(name);
    if (cols) cols.push(i);
    else map.set(name, [i]);
  });
  return map;
}

/**
 * Indexes, in column order, for a field under its bare and `Custom field (name)` headers.
 * @param {Map<string, number[]>} map
 * @param {string} name
 */
function fieldCols(map, name) {
  return [...(map.get(name) ?? []), ...(map.get(`Custom field (${name})`) ?? [])].sort((a, b) => a - b);
}

/**
 * First non-empty cell among the columns; short rows read as "".
 * @param {string[]} row
 * @param {number[]} cols
 */
function firstCell(row, cols) {
  for (const c of cols) if ((row[c] ?? "") !== "") return row[c];
  return "";
}

/**
 * @param {string[]} row
 * @param {number[]} cols
 */
function allCells(row, cols) {
  return cols.map((c) => row[c] ?? "").filter((v) => v !== "");
}

/** @param {Map<string, number[]>} map */
function missingOptional(map) {
  const hasPoints = fieldCols(map, "Story Points").length + fieldCols(map, "Story point estimate").length > 0;
  return [
    map.has("Parent") ? null : "Parent",
    map.has("Status category") ? null : "Status category",
    hasPoints ? null : "points",
    fieldCols(map, "Rank").length ? null : "Rank",
  ].filter((m) => m !== null);
}

/** @param {Map<string, number[]>} map */
function columnReader(map) {
  const one = (/** @type {string} */ name) => map.get(name) ?? [];
  return (/** @type {string[]} */ row, /** @type {number} */ order) => {
    const title = cleanTitle(firstCell(row, one("Summary")));
    const rawKey = firstCell(row, one("Issue key"));
    const key = cleanTitle(rawKey);
    return {
      key: key.text === "" ? "" : rawKey,
      id: firstCell(row, one("Issue id")),
      type: firstCell(row, one("Issue Type")),
      summary: title.text,
      cleaned: title.cleaned || key.cleaned,
      shortened: title.shortened,
      parentId: firstCell(row, one("Parent")),
      done: firstCell(row, one("Status category")) === "Done",
      points: [
        firstCell(row, fieldCols(map, "Story Points")),
        firstCell(row, fieldCols(map, "Story point estimate")),
      ],
      rank: firstCell(row, fieldCols(map, "Rank")),
      blocksOut: allCells(row, one("Outward issue link (Blocks)")),
      blocksIn: allCells(row, one("Inward issue link (Blocks)")),
      order,
    };
  };
}

/**
 * @param {string[][]} rows header first
 * @returns {{ ok: true, table: JiraTable } | { ok: false, reason: string }}
 */
export function readJiraTable(rows) {
  if (rows.length === 0) return { ok: false, reason: NOT_JIRA };
  const map = indexHeader(rows[0]);
  if (REQUIRED.some((name) => !map.has(name))) return { ok: false, reason: NOT_JIRA };
  const read = columnReader(map);
  /** @type {Ticket[]} */
  const tickets = [];
  const skipped = { incomplete: 0, duplicates: 0 };
  const keys = new Set();
  const ids = new Set();
  for (const row of rows.slice(1)) {
    const t = read(row, tickets.length);
    if (!t.key || !t.id || !t.summary) skipped.incomplete++;
    else if (keys.has(t.key) || ids.has(t.id)) skipped.duplicates++;
    else {
      keys.add(t.key);
      ids.add(t.id);
      tickets.push(t);
    }
  }
  return { ok: true, table: { tickets, missing: missingOptional(map), skipped } };
}

export const EMPTY_IMPORT = "that Jira export has no tickets to import";

/**
 * Splits non-epic rows into stories and skipped rows (rules 1-4).
 * @param {Ticket[]} tickets
 */
function classify(tickets) {
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const epicRows = tickets.filter((t) => t.type === "Epic");
  const aboveIds = new Set();
  for (const e of epicRows) {
    const parent = byId.get(e.parentId);
    if (parent && parent.type !== "Epic") aboveIds.add(parent.id);
  }
  const skipped = { subtasks: 0, done: 0, aboveEpic: 0 };
  /** @type {Ticket[]} */
  const stories = [];
  for (const t of tickets.filter((x) => x.type !== "Epic")) {
    if (aboveIds.has(t.id)) skipped.aboveEpic++;
    else if (/sub-?task/i.test(t.type)) skipped.subtasks++;
    else if (t.done) skipped.done++;
    else stories.push(t);
  }
  return { byId, epicRows, stories, skipped };
}

/** Counts titles that lost hidden characters or were shortened. @param {Ticket[]} used */
function countText(used) {
  return {
    cleaned: used.filter((t) => t.cleaned).length,
    shortened: used.filter((t) => t.shortened).length,
  };
}

/**
 * Links each story to a proven in-file epic and creates the epics (rules 5-6).
 * @param {ReturnType<typeof classify>} c
 */
function resolveEpics({ byId, epicRows, stories, skipped }) {
  const noEpic = { parentNotInExport: 0, parentNotEpic: 0 };
  /** @type {Map<string, string>} story key -> epic row id */
  const link = new Map();
  for (const s of stories) {
    const parent = byId.get(s.parentId);
    if (!s.parentId) continue;
    if (!parent) noEpic.parentNotInExport++;
    else if (parent.type !== "Epic") noEpic.parentNotEpic++;
    else link.set(s.key, parent.id);
  }
  const linked = new Set(link.values());
  const kept = epicRows.filter((e) => !e.done || linked.has(e.id));
  skipped.done += epicRows.length - kept.length;
  /** @type {Map<string, any>} epic row id -> epic */
  const epics = new Map();
  kept.forEach((e, i) => {
    const id = newId("epic");
    epics.set(e.id, { id, title: e.summary, colourKey: PALETTE[i % PALETTE.length] });
  });
  const text = countText(kept);
  return { epics, link, noEpic, text };
}

/**
 * First of the raw point cells that is a finite number above zero, rounded up (rule 7).
 * @param {string[]} cells
 */
function toPoints(cells) {
  for (const cell of cells) {
    const n = Number(cell.trim());
    if (cell.trim() !== "" && Number.isFinite(n) && n > 0) {
      return { points: Math.ceil(n), rounded: !Number.isInteger(n), defaulted: false };
    }
  }
  return { points: 1, rounded: false, defaulted: true };
}

/**
 * Stories by rank (plain string order), empty ranks last, then file order (rule 8).
 * @param {Ticket[]} stories
 */
function orderBacklog(stories) {
  const byRank = (/** @type {Ticket} */ a, /** @type {Ticket} */ b) => {
    if (a.rank !== b.rank) {
      if (a.rank === "") return 1;
      if (b.rank === "") return -1;
      return a.rank < b.rank ? -1 : 1;
    }
    return a.order - b.order;
  };
  return [...stories].sort(byRank);
}

/**
 * Blocks links as distinct blocker>blocked story pairs; unusable pairs are counted (rule 9).
 * @param {Ticket[]} tickets
 * @param {Map<string, string>} storyIdByKey
 */
function buildDeps(tickets, storyIdByKey) {
  /** @type {Map<string, string[]>} */
  const pairs = new Map();
  for (const t of tickets) {
    for (const y of t.blocksOut) pairs.set(`${t.key}>${y}`, [t.key, y]);
    for (const x of t.blocksIn) pairs.set(`${x}>${t.key}`, [x, t.key]);
  }
  const deps = [];
  let linksDropped = 0;
  for (const [blocker, blocked] of pairs.values()) {
    const a = storyIdByKey.get(blocker);
    const b = storyIdByKey.get(blocked);
    if (a && b && a !== b) deps.push({ id: newId("dep"), blockerId: a, blockedId: b });
    else linksDropped++;
  }
  return { deps, linksDropped };
}

/**
 * Builds the plan, ordered backlog and point counts from the classified stories.
 * @param {string} startDate
 * @param {ReturnType<typeof classify>} c
 * @param {ReturnType<typeof resolveEpics>} r
 */
function buildPlan(startDate, c, r) {
  const plan = createInitialState(startDate);
  const points = { defaulted: 0, rounded: 0 };
  const text = countText(c.stories);
  /** @type {Map<string, string>} */
  const storyIdByKey = new Map();
  for (const t of orderBacklog(c.stories)) {
    const p = toPoints(t.points);
    points.defaulted += p.defaulted ? 1 : 0;
    points.rounded += p.rounded ? 1 : 0;
    const id = newId("story");
    const epicRowId = r.link.get(t.key);
    const epicId = epicRowId ? r.epics.get(epicRowId).id : null;
    const title = cleanTitle(`${t.key} ${t.summary}`);
    if (title.shortened && !t.shortened) text.shortened++;
    plan.stories[id] = { id, title: title.text, summary: "", points: p.points, epicId };
    plan.backlog.push(id);
    storyIdByKey.set(t.key, id);
  }
  for (const e of r.epics.values()) plan.epics[e.id] = e;
  return { plan, points, storyIdByKey, text };
}

/**
 * Parses a Jira Cloud CSV export and maps it to a validated plan plus an import report.
 * @param {string} text
 * @param {string} startDate
 */
export function planFromJiraCsv(text, startDate) {
  const parsed = parseCsv(text);
  if (!parsed.ok) return parsed;
  const read = readJiraTable(parsed.rows);
  if (!read.ok) return read;
  const { tickets, missing, skipped: unread } = read.table;
  const c = classify(tickets);
  const r = resolveEpics(c);
  if (c.stories.length === 0 && r.epics.size === 0) return { ok: false, reason: EMPTY_IMPORT };
  const { plan, points, storyIdByKey, text: storyText } = buildPlan(startDate, c, r);
  const { deps, linksDropped } = buildDeps(tickets, storyIdByKey);
  plan.deps = deps;
  const checked = validatePlan(plan);
  if (!checked.ok) return checked;
  const report = {
    epics: r.epics.size, stories: c.stories.length, deps: deps.length, missing,
    skipped: { ...c.skipped, ...unread }, noEpic: r.noEpic, points, linksDropped,
    text: {
      cleaned: r.text.cleaned + storyText.cleaned,
      shortened: r.text.shortened + storyText.shortened,
    },
  };
  return { ok: /** @type {const} */ (true), plan, report };
}
