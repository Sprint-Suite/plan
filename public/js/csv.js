// @ts-check
/** Pure RFC 4180 CSV reader. Row 0 is the header; blank lines are dropped. */

const INVALID = "isn't a valid CSV file";

/** @param {string} text @returns {{ ok: true, rows: string[][] } | { ok: false, reason: string }} */
export function parseCsv(text) {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let row = [];
  let cell = "";
  let inQuotes = false;

  const endCell = () => { row.push(cell); cell = ""; };
  const endRow = () => {
    endCell();
    if (row.length > 1 || row[0] !== "") rows.push(row);
    row = [];
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch !== '"') cell += ch;
      else if (src[i + 1] === '"') { cell += '"'; i++; }
      else inQuotes = false;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") endCell();
    else if (ch === "\n") endRow();
    else if (ch === "\r" && src[i + 1] === "\n") continue;
    else cell += ch;
  }
  if (inQuotes) return { ok: false, reason: INVALID };
  if (cell !== "" || row.length > 0) endRow();
  return { ok: true, rows };
}
