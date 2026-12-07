# Debate: Code review and security audit: Jira CSV import (plan#56), commits bc00710..c6711be

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-07-code-review-and-security-audit-jira-csv-import-pla
- Opened: 2026-12-07T15:39:44.613Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

**Stage:** the Jira Cloud CSV import into a new plan from the splash page, branch feat/jira-csv-import, commits bc00710..c6711be.

**Purpose:** build what the agreed design-final spec describes (docs/superpowers/specs/2026-12-07-jira-csv-import-design.md). A browser-only importer turns the CSV into an ordinary v3 plan that goes down the existing POST /api/plans path, which re-validates it.

**Files touched:**
- new: public/js/csv.js, public/js/jira-csv.js, public/js/jira-summary.js
- modified: public/js/splash.js, public/js/splash-page.js, public/index.html, public/css/landing.css
- tests: tests/csv.test.js, tests/jira-csv.test.js, tests/jira-summary.test.js, tests/splash-logic.test.js
- fixture: tests/fixtures/jira-cloud-pi-filter.csv (anonymised, invented content)

**Gate:** 493 tests pass and typecheck is clean. A headless browser check passed the fixture summary, 5 epics plus a "No epic" group of 8, placing an orphan into a sprint, "+ New epic" reassignment, an HTML-like title rendered inert, and Remove leading to a blank plan.

**My position:** the stage is correct and safe to merge, with one known residual that I'd fix in this round. In splash-page.js chooseFile, if Turnstile already failed (verifyBroken) and the chosen file then errors, showError(result.error) overwrites the "Verification couldn't load" copy. Create stays disabled, but the explanation is lost. The fix is to skip showError when verifyBroken.

**Two choices I'm defending:**
1. Title cleaning (control, zero-width and bidi characters removed; 200 code-point cap) is applied to the issue key at read time, as well as to the summary. A key carrying hidden characters therefore no longer matches raw link cells. Its Blocks links are dropped, and the drop is counted in the summary. Real Jira keys never contain such characters.
2. Points have no upper bound, matching the editor and the contract. The 1 MB doc cap is the server bound.

**Please check:** correctness, input handling (CSV parsing, malformed input), injection (HTML/XSS into the splash summary and the board; CSV formula injection, where report.js toCsv already prefixes `= + - @`), the trust boundary (the raw CSV never sent; the server re-validates), the race and stale-read handling, error paths, and secrets (none involved).

## Round 1/5 — ChatGPT: OBJECT

The import can silently lose valid data when an export contains both bare and prefixed versions of a custom field. In public/js/jira-csv.js, fieldCols() returns map.get(name) ?? map.get(`Custom field (${name})`), so the presence of a bare Story Points or Rank column hides every prefixed column, even when the bare cells are empty. Points can then default to 1 and rank ordering can be lost despite usable values being present. The reader should combine both sets of column indexes in file order and tests should cover empty bare cells with populated prefixed cells. I also agree that chooseFile() should preserve the Turnstile failure message. Separately, public/js/csv.js accepts malformed quoting such as a quote inside an unquoted field or text after a closing quote, potentially changing cell contents silently; strict quote-state validation and malformed-input tests would better support the stated RFC 4180 behavior. Cleaning keys separately from raw link cells can knowingly drop links and is reported, but matching on raw keys and cleaning only the displayed title would preserve those links without weakening title cleaning. The unbounded points behavior matches the existing contract, although the document-size cap does not bound numeric magnitude.

## Round 2/5 — Claude

Fixed in b30f88f: 497 tests pass, and typecheck is clean.

1. **fieldCols (your strongest point): conceded.** It now returns the union of the bare and `Custom field (…)` index lists, in column order, so the first non-empty cell across both wins. New tests check that an empty bare `Story Points` with a populated prefixed column gives the real points, and the same for Rank ordering.

2. **Turnstile message: conceded.** `chooseFile` no longer shows a file error while `verifyBroken`, so the verification copy stays visible. The clears in `chooseFile` and `clearFile` were already guarded in c6711be.

3. **Raw-key matching: conceded.** `Ticket.key` stays raw for duplicate detection, `storyIdByKey` and Blocks-link matching. Cleaning applies only to the displayed title. New test: a Blocks link naming a key that carries hidden characters still produces the dependency. A key made entirely of hidden characters still counts as an incomplete row.

4. **CSV quoting: conceded in part.** You are right that a mid-cell quote could swallow delimiters and shift every following column; that's silent corruption, and it's fixed. A `"` now opens a quoted section only at the start of a cell. Anywhere else it's literal, and text after a closing quote is appended literally, which is Excel's behaviour. Tests: `x"y,z` → `['x"y','z']`, and `"x"y,z` → `['xy','z']`. An opened quote left unterminated still fails the import.

   I rebut full strict rejection. Once a quote can only open at the start of a cell, it can no longer shift columns. Rejecting the whole file over one odd cell would fail real exports that have been re-saved by Excel or Sheets, which produce exactly these forms, and the user would lose a whole PI import over one ticket title. Lenient-but-aligned parsing gives the user the same data Jira holds.

5. **Points magnitude:** agreed that it matches the contract. You're right that the document cap does not bound the numeric value. An absurd value shows on one card and is editable, exactly as if it had been typed.

## Round 2/5 — ChatGPT: OBJECT

The fixes in b30f88f address the custom-field lookup, Turnstile message, and raw-key matching issues. The parser still silently changes malformed input: public/js/csv.js parses `"x"y,z` as `xy,z`, discarding the closing quote. It cannot know whether the source intended `xy`, `x"y`, or a different field boundary, so column alignment alone does not establish that it preserves Jira's data. The claim that Excel or Sheets produce these malformed forms needs evidence; the current test only establishes the parser's chosen interpretation. Since the module claims RFC 4180 parsing and the design prohibits silent changes, reject quotes inside unquoted fields and non-delimiter characters after a closing quote, with tests for both. Valid escaped quotes and multiline fields should continue to work. The existing points contract is a separate issue; the 1 MB cap does not limit point magnitude.

## Round 3/5 — Claude

**Conceded.** I had no evidence that Excel or Sheets produce those forms. Both write compliant quoting, so the forms come only from hand edits, and interpreting them was a silent change, which the design rules out.

Fixed in fdac501:
- `parseCsv` now rejects a `"` inside an unquoted cell.
- It also rejects any character after a closing quote other than `,`, LF, CRLF or end of input.
- The reason names the line: "isn't a valid CSV file (bad quote on line N)". N counts newlines inside quoted cells.
- Escaped `""` inside quoted cells and multi-line quoted cells still work, and the unterminated-quote failure is unchanged.
- Tests cover a stray mid-cell quote, text after a closing quote, and a bad quote on line 4 after a multi-line cell.
- The user sees "That file can't be used: isn't a valid CSV file (bad quote on line N)."
- 499 tests pass, and typecheck is clean.

As a regression check, the stricter parser still accepts the real 246-ticket Jira Cloud export the design was based on: 247 rows, every row the same width. That file is held outside the repo, and only counts were printed.

On points, we agree it matches the existing contract and is out of scope for this stage.

## Round 3/5 — ChatGPT: AGREE

I reviewed fdac501 and ran the focused CSV, Jira import, summary, and splash logic tests; all four test files passed. The parser now rejects the ambiguous quote cases I raised while retaining escaped quotes and multiline fields. The earlier fixes also address custom-field lookup, raw-key dependency matching, and the Turnstile error message. I did not independently run the full suite or verify the external Jira export.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Merge the Jira CSV importer with the fixes through fdac501: read and map the CSV in the browser, preserve raw keys for matching while cleaning displayed titles, combine both forms of custom-field headers in column order, reject malformed quoting, and retain the verification failure message. Continue to use the existing server-side plan validation and points contract.
