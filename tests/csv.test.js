// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv } from "../public/js/csv.js";

/** @param {string} text */
function rowsOf(text) {
  const r = parseCsv(text);
  assert.equal(r.ok, true);
  return r.ok ? r.rows : [];
}

test("plain rows", () => {
  assert.deepEqual(rowsOf("a,b\n1,2\n"), [["a", "b"], ["1", "2"]]);
});

test("quoted comma, doubled quote, CRLF", () => {
  assert.deepEqual(rowsOf('a,b\r\n"x,y","say ""hi"""\r\n'), [["a", "b"], ["x,y", 'say "hi"']]);
});

test("multi-line quoted cell keeps column alignment", () => {
  const rows = rowsOf('a,b,c\n1,"l1\nl2, ""q""\r\nl3",3\n');
  assert.deepEqual(rows[1], ["1", 'l1\nl2, "q"\r\nl3', "3"]);
});

test("strips a leading BOM", () => {
  assert.deepEqual(rowsOf("﻿a\n1\n")[0], ["a"]);
});

test("skips blank lines", () => {
  assert.deepEqual(rowsOf("a\n\n1\n\n"), [["a"], ["1"]]);
});

test("no trailing newline", () => {
  assert.deepEqual(rowsOf("a\n1"), [["a"], ["1"]]);
});

test("unterminated quote fails", () => {
  assert.deepEqual(parseCsv('a\n"open'), { ok: false, reason: "isn't a valid CSV file" });
});

/** @param {string} text */
function reasonOf(text) {
  const r = parseCsv(text);
  return r.ok ? "" : r.reason;
}

test("a quote inside an unquoted cell is rejected with its line", () => {
  assert.equal(reasonOf('a,b\nx"y,z\n'), "isn't a valid CSV file (bad quote on line 2)");
});

test("text after a closing quote is rejected with its line", () => {
  assert.equal(reasonOf('a,b\n"x"y,z\n'), "isn't a valid CSV file (bad quote on line 2)");
});

test("the bad-quote line counts newlines inside quoted cells", () => {
  assert.equal(reasonOf('a,b\n"x\ny",z\nq"r,s\n'), "isn't a valid CSV file (bad quote on line 4)");
});

test("a closed quoted cell may end at CRLF or end of input", () => {
  assert.deepEqual(rowsOf('a\r\n"x"\r\n"y"'), [["a"], ["x"], ["y"]]);
});

const SMALL = { maxColumns: 3, maxCells: 6, maxCellLength: 5 };

test("a row wider than the column limit is rejected", () => {
  const r = parseCsv("a,b,c,d\n", SMALL);
  assert.deepEqual(r, { ok: false, reason: "it has more than 3 columns" });
});

test("more cells than the limit is rejected", () => {
  const r = parseCsv("a,b\n1,2\n3,4\n5,6\n", SMALL);
  assert.deepEqual(r, { ok: false, reason: "it has more than 6 cells" });
});

test("a cell longer than the limit is rejected, quoted or not", () => {
  const reason = "a cell is longer than 5 characters";
  assert.deepEqual(parseCsv("abcdef\n", SMALL), { ok: false, reason });
  assert.deepEqual(parseCsv('"abc,def"\n', SMALL), { ok: false, reason });
});

test("input at every limit still parses", () => {
  assert.deepEqual(parseCsv("abcde,b,c\n1,2,3\n", SMALL), { ok: true, rows: [["abcde", "b", "c"], ["1", "2", "3"]] });
});

test("adversarial input under the default limits is rejected quickly", () => {
  const cases = [",".repeat(5_000_000), "x".repeat(5_000_000), ("a,".repeat(1999) + "a\n").repeat(1200)];
  for (const text of cases) {
    const start = performance.now();
    assert.equal(parseCsv(text).ok, false);
    assert.ok(performance.now() - start < 5000, "rejects within a generous time budget");
  }
});

test("limits apply to a final row with no trailing newline", () => {
  const limits = { maxColumns: 2, maxCells: 2, maxCellLength: 5 };
  assert.deepEqual(parseCsv("a,b,c", limits), { ok: false, reason: "it has more than 2 columns" });
  assert.deepEqual(parseCsv("a,b\nc", limits), { ok: false, reason: "it has more than 2 cells" });
});

test("a quoted cell's line breaks count towards its length", () => {
  assert.deepEqual(parseCsv('"ab\ncd"\n', SMALL), { ok: true, rows: [["ab\ncd"]] });
  assert.deepEqual(parseCsv('"ab\ncdx"\n', SMALL), { ok: false, reason: "a cell is longer than 5 characters" });
});
