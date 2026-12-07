// @ts-check
/** Pure RFC 4180 CSV reader. Row 0 is the header; blank lines are dropped. */

const INVALID = "isn't a valid CSV file";

/** @typedef {{ rows: string[][], row: string[], cell: string, inQuotes: boolean, cellStart: boolean }} CsvState */

/** @param {string} text */
function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** @param {CsvState} s */
function endCell(s) {
  s.row.push(s.cell);
  s.cell = "";
  s.cellStart = true;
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
  else s.inQuotes = false;
  return i;
}

/** Consume one character outside quotes. A CR directly before LF belongs to the row end. @param {CsvState} s @param {string} src @param {number} i */
function stepPlain(s, src, i) {
  const ch = src[i];
  if (ch === '"' && s.cellStart) s.inQuotes = true;
  else if (ch === ",") endCell(s);
  else if (ch === "\n") endRow(s);
  else if (ch !== "\r" || src[i + 1] !== "\n") s.cell += ch;
  if (ch !== "," && ch !== "\n") s.cellStart = false;
}

/** @param {string} text @returns {{ ok: true, rows: string[][] } | { ok: false, reason: string }} */
export function parseCsv(text) {
  const src = stripBom(text);
  /** @type {CsvState} */
  const s = { rows: [], row: [], cell: "", inQuotes: false, cellStart: true };
  for (let i = 0; i < src.length; i++) {
    if (s.inQuotes) i = stepQuoted(s, src, i);
    else stepPlain(s, src, i);
  }
  if (s.inQuotes) return { ok: false, reason: INVALID };
  if (s.cell !== "" || s.row.length > 0) endRow(s);
  return { ok: true, rows: s.rows };
}
