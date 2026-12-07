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
