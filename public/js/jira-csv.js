// @ts-check
/** Reads a parsed Jira Cloud CSV (rows from parseCsv) into classified tickets. */

const NOT_JIRA = "this isn't a Jira CSV export";
const REQUIRED = ["Summary", "Issue key", "Issue id", "Issue Type"];

/**
 * @typedef {{
 *   key: string, id: string, type: string, summary: string, parentId: string,
 *   done: boolean, points: string[], rank: string,
 *   blocksOut: string[], blocksIn: string[], order: number
 * }} Ticket
 * @typedef {{ tickets: Ticket[], missing: string[], skipped: { incomplete: number, duplicates: number } }} JiraTable
 */

/** Header name -> every column index carrying it (Jira repeats headers). @param {string[]} header */
function indexHeader(header) {
  /** @type {Map<string, number[]>} */
  const map = new Map();
  header.forEach((name, i) => map.set(name, [...(map.get(name) ?? []), i]));
  return map;
}

/**
 * Indexes for a custom field under its bare or `Custom field (name)` header.
 * @param {Map<string, number[]>} map
 * @param {string} name
 */
function fieldCols(map, name) {
  return map.get(name) ?? map.get(`Custom field (${name})`) ?? [];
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
  return (/** @type {string[]} */ row, /** @type {number} */ order) => ({
    key: firstCell(row, one("Issue key")),
    id: firstCell(row, one("Issue id")),
    type: firstCell(row, one("Issue Type")),
    summary: firstCell(row, one("Summary")),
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
  });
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
