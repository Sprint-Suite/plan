# Jira CSV Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Start a new Sprintplan from a Jira Cloud filter's CSV export, chosen on the splash page, with epics, stories, points and "blocks" dependencies, and a summary line of what was imported and skipped.

**Architecture:** Three pure browser modules:
- `csv.js` reads the file.
- `jira-csv.js` turns the Jira rows into an ordinary v3 plan plus a report.
- `jira-summary.js` turns the report into the summary copy.

`splash-page.js` runs the import as soon as a `.csv` is chosen, shows the summary, and hands the plan to the existing `POST /api/plans` path, where the server validates it again. There are no server changes.

**Tech Stack:** Browser ES modules with `// @ts-check` (checked by `npm run typecheck`). Tests use `node --test`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-07-jira-csv-import-design.md`. Read it first; it holds the mapping table and the skip rules this plan implements.

## Global Constraints

- The produced plan must pass `validatePlan` (`public/js/plan-contract.js`) unchanged:
  - points are integers ≥ 1;
  - every story is placed exactly once (all of them go in `backlog`);
  - epic `colourKey` comes from `PALETTE`;
  - sprints equal `createInitialState(startDate).sprints`;
  - no self or duplicate dependency pairs.
- The raw CSV never leaves the browser. Only the mapped plan is sent.
- Every imported string reaches the DOM via `textContent` only.
- Required columns: `Summary`, `Issue key`, `Issue id`, `Issue Type`.
- Custom fields are found under either the bare name or `Custom field (<name>)`: `Story Points`, `Story point estimate`, `Rank`.
- An epic is a row with `Issue Type` exactly `Epic`. A sub-task is a row whose `Issue Type` matches `/sub-?task/i`.
- Story title is `` `${key} ${summary}` ``. Story `summary` is `""`.
- Epic colour is `PALETTE[i % PALETTE.length]` in import order.
- Ids come from `newId("epic" | "story" | "dep")` (`public/js/ids.js`).
- Code standards: 30-line functions, cyclomatic 10, 400-line files, comments under 25%. Standards lint is not wired in this repo, so hold these by hand.
- The gate is `npm test` plus `npm run typecheck`.

## Review Focus

These are the failure modes most likely to reach a user, with the test that pins each:

1. **A real Cloud export with a quoted multi-line description containing `","`, which can desync the columns.** Pinned by the Task 1 test `multi-line quoted cell keeps column alignment`.
2. **The same Blocks link written on both tickets, which could create a duplicate dependency and make `validatePlan` reject the whole import.** Pinned by the Task 3 test `fixture: 3 dependencies, de-duplicated`.
3. **A Done epic whose open stories are imported, which could leave stories pointing at an epic that was never created.** Pinned by the Task 3 test `skipped Done epic is still created when a story names it`.
4. **A second file chosen, or Remove clicked, while the first is still being read, which could create a plan from the wrong file.** Pinned by the Task 4 test `stale read is discarded`.
5. **An HTML-like ticket title, which must never be interpreted as markup.** Pinned by the Task 5 headless check.

---

### Task 1: CSV reader

**Files:**
- Create: `public/js/csv.js`
- Test: `tests/csv.test.js`

**Interfaces:**
- Produces: `parseCsv(text: string) → { ok: true, rows: string[][] } | { ok: false, reason: string }`. Row 0 is the header. Blank lines are dropped.

- [ ] **Step 1: Write the failing tests** in `tests/csv.test.js`:
  - `plain rows`: `"a,b\n1,2\n"` → rows `[["a","b"],["1","2"]]`.
  - `quoted comma, doubled quote, CRLF`: `'a,b\r\n"x,y","say ""hi"""\r\n'` → `[["a","b"],["x,y",'say "hi"']]`.
  - `multi-line quoted cell keeps column alignment`: `'a,b,c\n1,"l1\nl2, ""q""\r\nl3",3\n'` → row 1 is `["1",'l1\nl2, "q"\r\nl3',"3"]`.
  - `strips a leading BOM`: `"﻿a\n1\n"` → header `["a"]`.
  - `skips blank lines`: `"a\n\n1\n\n"` → `[["a"],["1"]]`.
  - `no trailing newline`: `"a\n1"` → `[["a"],["1"]]`.
  - `unterminated quote fails`: `'a\n"open'` → `{ ok: false, reason: "isn't a valid CSV file" }`.
- [ ] **Step 2: Run** `node --test tests/csv.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement `parseCsv`.** Use a single-pass character state machine, with states unquoted / in-quotes / quote-seen. Keep `\r` that sits inside quotes. Outside quotes, treat `\r\n` and `\n` as row ends.
- [ ] **Step 4: Run** `node --test tests/csv.test.js && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(import): RFC 4180 CSV reader (plan#56)`.

### Task 2: Jira rows → classified tickets

**Files:**
- Create: `public/js/jira-csv.js`
- Test: `tests/jira-csv.test.js` (add a helper `csvOf(header, rows)` that builds CSV text from arrays, quoting every cell)

**Interfaces:**
- Consumes: `parseCsv` (Task 1).
- Produces (exported for Task 3 and the tests):
  - `readJiraTable(rows: string[][]) → { ok: true, table: JiraTable } | { ok: false, reason: string }`
    - `JiraTable = { tickets: Ticket[], missing: string[], skipped: { incomplete: number, duplicates: number } }`
    - `Ticket = { key, id, type, summary, parentId, done: boolean, points: string[] /* [storyPoints, estimate] raw */, rank: string, blocksOut: string[], blocksIn: string[], order: number }`
    - `missing` holds the names of absent optional columns, from `"Parent"`, `"Status category"`, `"points"` and `"Rank"`.

- [ ] **Step 1: Write the failing tests:**
  - `missing required column`: a header without `Issue id` gives `{ ok: false, reason: "this isn't a Jira CSV export" }`.
  - `finds custom fields under either name`: `Custom field (Story Points)` and a bare `Story Points` both fill `points[0]`; `Custom field (Rank)` fills `rank`.
  - `reads every repeated column`: two `Outward issue link (Blocks)` columns give `blocksOut` = both non-empty values.
  - `short rows pad, long rows truncate`: a row with fewer cells reads the missing ones as `""`.
  - `done from Status category`: `"Done"` gives `done: true`.
  - `incomplete and duplicate rows are counted, first wins`: an empty `Summary` row increments `skipped.incomplete`. A repeated `Issue key` or `Issue id` increments `skipped.duplicates` and keeps the first row.
  - `lists missing optional columns`: a header with only the four required columns gives `missing` = `["Parent","Status category","points","Rank"]`.
- [ ] **Step 2: Run** `node --test tests/jira-csv.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement `readJiraTable`.** Build a header map from name to index list, so repeated headers keep every index. Look up a custom field via `cols(name) ?? cols(\`Custom field (${name})\`)`.
- [ ] **Step 4: Run** the test file plus `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(import): read Jira CSV rows into tickets (plan#56)`.

### Task 3: Tickets → plan + report

**Files:**
- Modify: `public/js/jira-csv.js`. If it would pass 400 lines, split the mapping out into `public/js/jira-plan.js`.
- Test: `tests/jira-csv.test.js`

**Interfaces:**
- Consumes: `readJiraTable`, `createInitialState` (`store.js`), `newId` (`ids.js`), `PALETTE` (`epic-palette.js`), `validatePlan` (`plan-io.js`).
- Produces:
  - `planFromJiraCsv(text: string, startDate: string) → { ok: true, plan, report: JiraReport } | { ok: false, reason: string }`
  - `JiraReport = { epics, stories, deps, missing: string[], skipped: { subtasks, done, incomplete, duplicates, aboveEpic }, noEpic: { parentNotInExport, parentNotEpic }, points: { defaulted, rounded }, linksDropped }` (all numbers except `missing`).

**Rules** (the spec's Mapping and Skipped rows sections, in this order):
1. Epic rows (type `Epic`) are epic candidates. Their own `Parent` is ignored.
2. A non-epic row named as `Parent` by an in-file epic is above-epic: skip it (`aboveEpic`).
3. Sub-task by type name: skip it (`subtasks`).
4. A non-epic `done` row: skip it (`done`).
5. Everything else is a story. Its epic is set as follows:
   - the parent is an in-file epic: link it;
   - the parent is not in the file: no epic (`parentNotInExport`);
   - the parent is an in-file non-epic: no epic (`parentNotEpic`);
   - there is no parent: no epic.
6. An epic is created if it is not done, **or** if any imported story links to it. Count a done epic left uncreated in `done`.
7. Points: the first of `[storyPoints, estimate]` that parses to a finite number > 0. Apply `Math.ceil`, and count it in `rounded` if the value was fractional. If no value qualifies, use 1 and count it in `defaulted`.
8. Backlog order: stories sorted by `rank` with plain string comparison. An empty rank sorts last, then by `order`.
9. Dependencies:
   - outward X→Y and inward-on-Y-from-X give the pair blocker X, blocked Y;
   - pairs are de-duplicated by key;
   - an end that isn't an imported story, or a pair that links a story to itself, is dropped and counted in `linksDropped`, once per distinct pair.
10. No stories and no epics: `{ ok: false, reason: "that Jira export has no tickets to import" }`.
11. Finally run `validatePlan`. On failure, return its reason. (This must never happen; the tests assert it.)

- [ ] **Step 1: Write the failing tests:**
  - `fixture totals`: read `tests/fixtures/jira-cloud-pi-filter.csv` with `planFromJiraCsv(text, "2026-12-14")`. Expect:
    - `report.epics === 5`, `report.stories === 38`, `report.deps === 3`;
    - `report.skipped.subtasks === 2`;
    - `report.noEpic.parentNotInExport === 6`;
    - `report.points.defaulted === 0`;
    - `report.linksDropped === 1`;
    - `validatePlan(plan).ok === true`.
  - `fixture: 3 dependencies, de-duplicated`: map the dependency pairs back to issue keys; expect the set `{NOVA-106>NOVA-107, NOVA-106>NOVA-108, NOVA-111>NOVA-112}`.
  - `fixture: stories under the right epic`: every story whose fixture row has `Parent key` `NOVA-101` has the `epicId` of the epic titled `Self-serve onboarding`.
  - `title carries the key`: story NOVA-106's title starts with `"NOVA-106 "`. Its `summary === ""`.
  - `estimate-only points`: a story with only `Story point estimate` `"3.0"` gets 3 points.
  - `points rules`:
    - `"2.5"` → 3, with `rounded` 1;
    - `""`, `"0.0"`, `"-2"`, `"abc"` and `"1e309"` → 1 each, with `defaulted` 5.
  - `skipped Done epic is still created when a story names it`: a Done epic with one open child gives 1 epic, and `skipped.done === 0`. A Done epic with no imported child gives 0 epics, and `skipped.done === 1`.
  - `Initiative above an in-file epic`: an Initiative row named by an Epic's `Parent` is skipped (`aboveEpic` 1), and that Epic is imported normally.
  - `ambiguous parents`: a Story under an in-file Story, and a Feature row with its child but no Epic in the file, import without an epic. `parentNotEpic` counts the children, and nothing is counted as a sub-task.
  - `Relates links ignored`: the fixture's NOVA-114/NOVA-115 Relates link produces no dependency.
  - `rank order`: the backlog's first story is the lowest-rank non-epic row.
  - `empty import`: a file containing only sub-tasks gives `{ ok: false, reason: "that Jira export has no tickets to import" }`.
- [ ] **Step 2: Run** `node --test tests/jira-csv.test.js`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement `planFromJiraCsv`** following the rules above. Keep each rule group in its own function of 30 lines or fewer: `classify`, `resolveEpics`, `toPoints`, `buildDeps` and `orderBacklog`.
- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: PASS, with the existing 448 tests still passing.
- [ ] **Step 5: Commit** `feat(import): map Jira tickets to a validated plan (plan#56)`.

### Task 4: Summary copy and file-selection controller

**Files:**
- Create: `public/js/jira-summary.js` (pure)
- Modify: `public/js/splash.js` (add `createBoardFileReader`)
- Test: `tests/jira-summary.test.js`, and extend `tests/splash-logic.test.js`

**Interfaces:**
- Consumes: `planFromJiraCsv`, `JiraReport` (Task 3), and the existing `savedBoardFromFile`.
- Produces:
  - `summaryLines(report: JiraReport) → string[]`. Line 1 is always `Jira: <n> epic(s) · <n> stor(y|ies) · <n> dependenc(y|ies)`. Line 2 joins the non-zero items with ` · `. Line 2 is omitted when it would be empty.
  - `createBoardFileReader(read: (file) → Promise<{ plan?, error?, summary?: string[] }>) → { select(file | null): Promise<…> | null, current(): Promise<…> | null, busy(): boolean }`. `select(null)` clears the reader. A result whose selection counter is stale resolves to `{ stale: true }`, and the page ignores it.
  - `readBoardFile(file, startDate) → Promise<{ plan?, error?, summary? }>`. It routes to `planFromJiraCsv` when `/\.csv$/i.test(file.name)` and to `savedBoardFromFile(JSON.parse(text))` otherwise, keeping today's JSON error copy. CSV failures read `` `That file can't be used: ${reason}.` ``.

**Line 2 copy, in this order, each item shown only when its count is non-zero:**
- `Skipped <n> sub-task(s)`
- `Skipped <n> done`
- `Skipped <n> incomplete row(s)`
- `Skipped <n> duplicate(s)`
- `Skipped <n> ticket(s) above epic level`
- `<n> stor(y|ies) had no points, set to 1`
- `<n> point value(s) rounded up`
- `<n> link(s) to tickets outside the import dropped`
- `<n> stor(y|ies)' parent wasn't in the export, so no epic. Include epics in the filter`
- `<n> stor(y|ies) under a parent that isn't an epic`
- then one item for each missing column:
  - `no Parent column, stories have no epic`
  - `no Status category column, Done tickets not filtered`
  - `no points column, all stories set to 1`
  - `no Rank column, file order kept`

- [ ] **Step 1: Write the failing tests:**
  - `summaryLines`:
    - the fixture report gives `["Jira: 5 epics · 38 stories · 3 dependencies", "Skipped 2 sub-tasks · 1 link to tickets outside the import dropped · 6 stories' parent wasn't in the export, so no epic. Include epics in the filter"]`;
    - a 1-epic, 1-story, 0-dependency report with no skips gives exactly one line, with singular nouns.
  - `stale read is discarded`: with a fake `read` whose promises resolve manually, `select(a)` then `select(b)`, then resolve `a`. Expect `a`'s promise to resolve `{ stale: true }` and `current()` to be `b`'s promise.
  - `busy while pending`: `busy()` is true until the read settles. `select(null)` makes it false and `current()` null.
  - `readBoardFile routes by extension`: the fixture as `{ name: "PI.CSV", text: async () => csv }` gives `plan` and `summary`. A `.json` saved board gives `plan` with no `summary`.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement** `summaryLines`, `createBoardFileReader` and `readBoardFile`. The controller holds `{ seq, promise, pending }`. `select` increments `seq` and wraps `read(file)` so that it resolves `{ stale: true }` when `seq` has moved on.
- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(import): Jira summary copy and file-selection reader (plan#56)`.

### Task 4b: Clean imported titles

**Files:**
- Modify: `public/js/jira-csv.js`, `public/js/jira-summary.js`
- Test: `tests/jira-csv.test.js`, `tests/jira-summary.test.js`

**Interfaces:**
- Produces:
  - `cleanTitle(raw: string) → { text: string, cleaned: boolean, shortened: boolean }`, exported from `jira-csv.js`.
  - `JiraReport` gains `text: { cleaned: number, shortened: number }`.
  - `summaryLines` gains two items after the points items: `<n> title(s) had hidden characters removed` and `<n> title(s) shortened to 200 characters`.

Rules: the spec section "Cleaning imported text", verbatim. Apply `cleanTitle` to each epic's title and to each story's summary before the key is prefixed. Then cap the full story title (`key + " " + cleaned summary`) at 200 code points. Count each title at most once per flag. A summary that is empty after cleaning counts in `skipped.incomplete`.

- [ ] **Step 1: Write the failing tests:**
  - `cleanTitle strips hidden characters`: `"a\u200Bb\u202Ec\u0007"` → `{ text: "abc", cleaned: true, shortened: false }`.
  - `cleanTitle whitespace`: `"  a\n\tb  "` → `"a b"`, with `cleaned` false, since whitespace normalising alone is not "hidden".
  - `cleanTitle caps at 200 code points`: 250 × `"😀"` → `Array.from(text).length === 200`, ending `"…"`, with `shortened` true.
  - `import counts cleaned and shortened`: a CSV with one zero-width summary and one 300-char summary gives `report.text` `{ cleaned: 1, shortened: 1 }`, and every story title is 200 code points or fewer.
  - `invisible-only summary is incomplete`: a summary of `"\u200B\u200B"` gives `skipped.incomplete === 1`.
  - `summaryLines` includes `"1 title had hidden characters removed"` and `"1 title shortened to 200 characters"`.
  - The fixture report has `text` `{ cleaned: 0, shortened: 0 }`, and its summary lines are unchanged.
- [ ] **Step 2: Run** the two test files. Expected: FAIL.
- [ ] **Step 3: Implement.** `cleanTitle` uses a single character-class regex for removal, and `Array.from` for the cap.
- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(import): strip hidden characters and cap imported titles (plan#56)`.

### Task 5: Splash wiring and headless acceptance check

**Files:**
- Modify: `public/index.html:82-87`
  - label → `Start from a saved board or Jira export <span class="lp-opt">(optional)</span>`;
  - `accept=".json,application/json,.csv,text/csv"`;
  - add `<p id="board-file-summary" class="lp-file-summary" role="status" hidden></p>`;
  - add the hint `<p class="lp-hint">Jira: Filter → Export → CSV (all fields)</p>`.
- Modify: `public/js/splash-page.js`:
  - the change, Remove and saved-box handlers;
  - `chosenBoard()`;
  - `syncButton()` / `setPending()`, which also disable Create while `reader.busy()`.
- Modify: `public/css/landing.css`: `.lp-file-summary` and `.lp-hint`, small muted text using the existing `lp-` tokens.

**Interfaces:**
- Consumes: `createBoardFileReader`, `readBoardFile` (Task 4), and `nextMonday` (`date.js`). Pass `startDate = nextMonday(new Date().toISOString().slice(0, 10))`.

- [ ] **Step 1: Wire the page.**
  - **File change:** call `reader.select(file)`, then `syncButton()`. When the read resolves and is not stale, render `summary` lines into `#board-file-summary`, one `<span>` per line set with `textContent`, or show the read's `error` through `showError`. Then `syncButton()` again.
  - **Remove, and ticking the saved box:** call `reader.select(null)` and hide the summary.
  - **`chosenBoard()`:** when a file is chosen, `await reader.current()` and use its `{ plan, error }`. Never re-read the file, and never fall back to the saved box.
- [ ] **Step 2: Typecheck** with `npm run typecheck`. Expected: PASS.
- [ ] **Step 3: Headless acceptance check.** Write a scratch `.cjs` script outside the repo, using the Playwright recipe and dev run command in memory `dev-env-verification`, with Turnstile stubbed. Steps:
  1. Open `/`, fill the plan name and your name, and set the file input to the fixture. Assert that `#board-file-summary` text equals the two `summaryLines` strings from Task 4.
  2. Click Create. On the board, assert 5 epic groups plus a trailing "No epic" group holding 8 stories (6 with a parent not in the export, plus 2 with no parent).
  3. **David's use-case, part 1:** drag one "No epic" story into Sprint 1 and assert it appears there.
  4. **David's use-case, part 2:** open another "No epic" story, use "+ New epic" to create `Orphan home`, save, and assert the story now sits under the `Orphan home` group.
  5. **XSS:** repeat step 1 with a copy of the fixture whose NOVA-106 summary is `<img src=x onerror="window.__xss=1">`. Assert `window.__xss` is undefined on the splash and on the board, and that the card text contains the literal `<img`.
  6. Choose the fixture, then immediately click Remove. Assert the summary is hidden and Create still makes a **blank** plan.

  Expected: every assertion passes. Save one screenshot of the splash summary and one of the board.
- [ ] **Step 4: Run the full gate once:** `npm test && npm run typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(import): Jira CSV on the splash picker (plan#56)`.

---

After Task 5: run the whole-branch review, then the TagTeam **stage-review** ("Code review and security audit: Jira CSV import"). Then open the PR with `gh pr create --repo Sprint-Suite/plan --head feat/jira-csv-import`.
