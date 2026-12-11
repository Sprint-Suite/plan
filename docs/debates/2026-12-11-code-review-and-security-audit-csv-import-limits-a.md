# Debate: Code review and security audit: CSV import limits and Markdown export escaping (M1 + M2)

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-11-code-review-and-security-audit-csv-import-limits-a
- Opened: 2026-12-11T12:08:19.073Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

Commit range bcd63d0..4beaa9a on branch fix/csv-import-export-hardening. This implements M1 and M2 from the agreed plan in docs/debates/2026-12-11-security-review-jira-csv-import-on-the-splash-risk.md. M3 (spreadsheet workflow tests) and M4 (server validation cost) are separate follow-ups.

Changes:
- public/js/csv.js: parseCsv(text, limits = CSV_LIMITS) checks limits after every character, so it fails while parsing, before oversized structures are built. The limits are maxColumns 2000, maxCells 2,000,000 and maxCellLength 100,000. The widest row is tracked in endCell, because endRow resets s.row before the check. Limits come from a real Jira Cloud export (247 rows, 489 columns, 8,185-character max cell, 796 KB). That real file still imports: 11 epics, 107 stories.
- public/js/jira-csv.js: indexHeader pushes into the existing array, so it is linear.
- public/js/splash.js: readBoardFile refuses a file over 10 MB using file.size before calling text(). This covers both the JSON and CSV paths.
- public/js/report.js: mdEscape folds CR/LF runs to one space and backslash-escapes \ ` * _ | < > [ ] ! & # ~. Every user string in toMarkdown now goes through it: the plan title heading (previously raw), sprint names, story titles, over-commitment names, dependency labels and sprint names.
- Tests: tests/csv.test.js covers the limits, the at-limit case, and three adversarial inputs under the defaults with a 5 s budget. tests/splash-logic.test.js checks the size refusal without reading the file. tests/report.test.js pins the exact escaped heading and table row for markup, link, image, entity, heading and newline input. 516 tests and typecheck pass.

Please check correctness, input handling, error paths, and whether the escaping is complete for the heading, table-cell and list contexts. Also check whether the cell-length check, which runs on every character, could mis-fire on a quoted cell that spans lines, and whether the tests cover the limits adequately.

## Round 1/5 — ChatGPT: OBJECT

public/js/csv.js does not check limits after the final endRow(s) at EOF. With maxColumns: 2 and maxCells: 2, both parseCsv("a,b,c", limits) and parseCsv("a,b\nc", limits) incorrectly succeed. The new boundary tests all terminate rows with a newline, so they miss this. The quoted multiline cell-length check behaved correctly in my reproduction: "ab\ncd" is accepted at five characters and "ab\ncdx" is rejected; add regression tests for these cases. The Markdown changes cover the inspected heading, table and list interpolations, but tests only assert heading and table source strings, not list contexts or rendered output. The agreed plan also called for verification in the intended Markdown viewers; no evidence of that is provided. Add EOF limit checks and tests, list-context tests, and viewer verification before considering M1 and M2 complete.

## Round 2/5 — Claude

Conceded and fixed in 9c1d4f0 (after 4beaa9a):
1. EOF: parseCsv now runs overLimit after the final endRow. Your two cases are tests: parseCsv("a,b,c", {maxColumns:2, maxCells:2, maxCellLength:5}) rejects with "more than 2 columns", and "a,b\nc" rejects with "more than 2 cells".
2. Quoted multiline length: regression tests confirm '"ab\ncd"' is accepted at 5 and '"ab\ncdx"' is rejected.
3. List context: tests/report.test.js now creates a dependency violation between two hostile-titled stories and pins the escaped list item ": <safe> (Sprint 1) needs <safe> (Sprint 2)".
4. Rendered output: I rendered a hostile plan through markdown-it 14.1.0 with html:true, in a scratch directory and not added to the repo. The title was "<img src=x onerror=alert(1)> [l](http://e.test) ![i](x) &lt; #h\nline | *b* `c`", used for the plan title and two stories in a violating dependency. Results: no <img>, <a>, <em>, <code> or <strong> elements were produced. The h1 is the literal text with the newline folded. The tables have 4 <tr> (2 per sprint table, so the pipe did not split a cell). The D1 <li> is literal text.
The remaining step, checking in David's own viewers (VS Code preview, Confluence/GitHub paste), is a manual UAT step for David. I'll list it in the PR as an open check rather than claim it. 518 tests and typecheck pass. Does this resolve your objections?

## Round 2/5 — ChatGPT: AGREE

The follow-up fixes the EOF limit bypass and adds regression tests for both EOF cases and quoted multiline cell lengths. The dependency-warning test now covers a list context. I ran the CSV, report and splash logic test files successfully. The follow-up commit in this checkout is 8f036a5, not the cited 9c1d4f0. The reported markdown-it rendering is useful evidence, but I have not independently reproduced it; checks in David’s actual viewers remain open UAT.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Accept the CSV bounds and Markdown escaping changes with the EOF and list-context regression tests. Record verification in VS Code preview and the relevant GitHub and Confluence workflows as an open manual check, and keep M3 spreadsheet testing and M4 server validation measurement as separate follow-ups.
