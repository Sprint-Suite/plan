// @ts-check
/** Pure RFC 4180 CSV reader. Row 0 is the header; blank lines are dropped. */

const INVALID = "isn't a valid CSV file";

/** Bounds on a hostile file's cost. A real Jira export measured 489 columns and an 8,185-character cell. */
export const CSV_LIMITS = { maxColumns: 2000, maxCells: 2_000_000, maxCellLength: 100_000 };

/** @typedef {typeof CSV_LIMITS} CsvLimits */
/** @typedef {{ rows: string[][], row: string[], cell: string, inQuotes: boolean, cellStart: boolean, closed: boolean, line: number, cells: number, widest: number }} CsvState */

/** @param {string} text */
function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** @param {CsvState} s */
function endCell(s) {
  s.row.push(s.cell);
  s.cells++;
  s.widest = Math.max(s.widest, s.row.length);
  s.cell = "";
  s.cellStart = true;
  s.closed = false;
}

/** A row of one empty cell is a blank line and is dropped. @param {CsvState} s */
function endRow(s) {
  endCell(s);
  if (s.row.length > 1 || s.row[0] !== "") s.rows.push(s.row);
  s.row = [];
}

/** Consume one character inside quotes; returns the next index. @param {CsvState} s @param {string} src @param {number} i */
function stepQuoted(s, src, i) {
  if (src[i] !== '"') s.cell += src[i];
  else if (src[i + 1] === '"') { s.cell += '"'; return i + 1; }
  else { s.inQuotes = false; s.closed = true; }
  return i;
}

/** Consume one character outside quotes; false on a misplaced quote or text after a closing quote. @param {CsvState} s @param {string} src @param {number} i */
function stepPlain(s, src, i) {
  const ch = src[i];
  const crOfCrlf = ch === "\r" && src[i + 1] === "\n";
  if (ch === '"' && s.cellStart) s.inQuotes = true;
  else if (ch === '"' || (s.closed && ch !== "," && ch !== "\n" && !crOfCrlf)) return false;
  else if (ch === ",") endCell(s);
  else if (ch === "\n") endRow(s);
  else if (!crOfCrlf) s.cell += ch;
  if (ch !== "," && ch !== "\n") s.cellStart = false;
  return true;
}

/** @param {CsvState} s @param {CsvLimits} limits @returns {string | null} */
function overLimit(s, limits) {
  if (s.cell.length > limits.maxCellLength) return `a cell is longer than ${limits.maxCellLength} characters`;
  if (s.widest > limits.maxColumns) return `it has more than ${limits.maxColumns} columns`;
  return s.cells > limits.maxCells ? `it has more than ${limits.maxCells} cells` : null;
}

/**
 * @param {string} text @param {CsvLimits} [limits]
 * @returns {{ ok: true, rows: string[][] } | { ok: false, reason: string }}
 */
export function parseCsv(text, limits = CSV_LIMITS) {
  const src = stripBom(text);
  /** @type {CsvState} */
  const s = { rows: [], row: [], cell: "", inQuotes: false, cellStart: true, closed: false, line: 1, cells: 0, widest: 0 };
  for (let i = 0; i < src.length; i++) {
    if (s.inQuotes) i = stepQuoted(s, src, i);
    else if (!stepPlain(s, src, i)) return { ok: false, reason: `${INVALID} (bad quote on line ${s.line})` };
    if (src[i] === "\n") s.line++;
    const over = overLimit(s, limits);
    if (over) return { ok: false, reason: over };
  }
  if (s.inQuotes) return { ok: false, reason: INVALID };
  if (s.cell !== "" || s.row.length > 0) endRow(s);
  const over = overLimit(s, limits);
  if (over) return { ok: false, reason: over };
  return { ok: true, rows: s.rows };
}
