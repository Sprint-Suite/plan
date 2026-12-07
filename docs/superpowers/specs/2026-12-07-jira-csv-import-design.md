# Jira CSV import — design (plan#56)

Date: 2026-12-07. Status: approved by David 2026-12-07 (design-final agreed with ChatGPT).

## Intent

A team prepares a PI planning filter in Jira Cloud that lists its planning candidates, exports it as CSV, and starts a Sprintplan from that file. The epics and stories arrive in the backlog with their points and "blocks" dependencies, so the planning session starts from the real backlog rather than retyping it.

## Goals

- Start a **new** plan from a Jira Cloud "Export → CSV (all fields)" (or "current fields") file, from the splash page.
- Epics become epics. Stories, bugs and other standard tickets become stories under the right epic. Points carry across. "Blocks" links between imported tickets become dependencies.
- Before the plan is created, a one-line summary shows what was imported and what was skipped or adjusted.

## Non-goals

- Importing into an existing live plan (David, 2026-12-07).
- Jira Data Center/Server column names (David's Jira is Cloud). The parser is not written to exclude them, but they are not tested.
- Mapping Jira sprints onto Plan's sprints. Everything lands in the backlog.
- Choosing tickets inside Plan. The Jira filter does the selecting.
- A column-matching step. Add one only if a real export breaks the import.
- Syncing back to Jira, or any call to Jira's API.
- Jira sites that rename the epic-level issue type. An epic is a row whose `Issue Type` is `Epic`.

## Anti-goals

- **The raw CSV reaching the server.** The file is read in the browser. Only the mapped plan data is sent and stored: issue keys, titles, points, epic names and dependencies. It goes through the existing create path and its existing validation and size limits, exactly as if the team had typed it.
- **Stories placed under the wrong epic.**
- **Silent changes.** Every skip and adjustment is counted in the summary line.

## Constraints

- The produced document must pass `validatePlan` (`public/js/plan-contract.js`) unchanged. In particular: points are whole numbers ≥ 1, every story is placed exactly once, each dependency links two distinct known stories with no duplicate pair, epic colours come from `PALETTE`, and sprints equal `generateSprints(settings)`.
- 1 MB document cap (`server/limits.js`). A too-large import gets the existing "too large" message.
- Browser-only, no build step, no new dependencies (the repo vendors only dragula).

## Approaches considered

1. **One picker that accepts a saved board or a Jira CSV, with a summary line under it.** Chosen by David. This is the smallest change and reuses the existing create and error paths. Selection stays in Jira's filter.
2. A separate "Import from Jira" picker with a tick-box preview of the tickets. About 2–3× the UI work, and it duplicates what the filter already does.
3. Option 1 plus a column-matching step. It only earns its place for unusual Jira setups; Cloud's column names are standard.

## Design

### Where it plugs in

- `public/index.html`: the picker label becomes "Start from a saved board or Jira export (optional)". `accept` gains `.csv,text/csv`.
- `public/js/splash-page.js` `chosenBoard()`: a `.csv` file name (case-insensitive) is routed to the Jira importer; everything else goes down the existing JSON path, unchanged.
- The import runs **when the file is chosen** (the input's `change` event), not on submit. The summary line renders from that result, in a `role="status"` element written with `textContent` only. The pending read's promise is cached against the chosen `File`, and `chosenBoard()` awaits that same promise on submit. It never falls through to a blank plan or an earlier file. **Create stays disabled while a read is in flight.** Each read carries a selection counter, and a read that finishes after the selection has changed is discarded. The selection changes on: another file, Remove, or ticking "Start from the plan saved in this browser" (which already clears the file input). Remove clears both the line and the cache.
- New pure module **`public/js/jira-csv.js`**, exporting:
  - `parseCsv(text) → string[][]`
  - `planFromJiraCsv(text, startDate) → { ok: true, plan, report } | { ok: false, reason }`

  Ids and the clock come from the caller or `newId`, as elsewhere.

### Reading the CSV

- RFC 4180, hand-written: quoted fields, doubled quotes, commas and line breaks (LF or CRLF) inside quotes. A leading BOM is stripped.
- Malformed input: a quote left open at end of file fails the import ("isn't a valid CSV file"). A row shorter than the header reads its missing cells as empty. Cells beyond the header width are ignored. Blank lines are skipped.
- **Repeated headers are kept.** Columns are looked up by name to a list of indexes, so every `Labels`, link and other repeated column is read.
- Required columns: `Summary`, `Issue key`, `Issue id`, `Issue Type`. If any is missing → `{ ok: false, reason: "this isn't a Jira CSV export" }`.
- Custom fields are exported as `Custom field (<name>)`. A field named below (`Story Points`, `Story point estimate`, `Rank`) is found under either form: the bare name or the `Custom field (…)` form.
- Optional columns missing from the export do not fail the import, but each one is named in the summary line, so a "current fields" export can never lose data silently:
  - no `Parent`: "no Parent column, stories have no epic";
  - no `Status category`: "no Status category column, Done tickets not filtered";
  - neither points column: "no points column, all stories set to 1";
  - no `Rank`: "no Rank column, file order kept".

### Mapping (Jira Cloud columns, confirmed against a real export)

| Plan | From |
|---|---|
| Epic | rows with `Issue Type` = `Epic`. Title = `Summary` (Cloud leaves `Epic Name` empty). |
| Epic colour | `PALETTE[i % 8]` in import order, the same rotation the app uses. Jira's colours are ignored. |
| Story | every other row that isn't skipped (Story, Bug, Task, Deployment, …). |
| Story title | `"<Issue key> <Summary>"`, e.g. `NOVA-106 Add sign-up form`, so the key shows on the card. |
| Story summary | empty. Jira descriptions are not imported: they are long, carry markup and add size. |
| Story → epic | only a parent **proven** to be an epic: the story's `Parent` (numeric id) matched to a row in the file whose `Issue Type` is `Epic`. |
| Parent not in the file | the parent's type can't be known (it may be a story whose sub-task has a custom type name), so the story is left **without an epic** and counted: "6 stories' parent wasn't in the export, so they have no epic. Include epics in the filter." |
| Epic in the file but skipped (e.g. Done) | the epic is still created from its own row if any imported story names it, so its stories stay grouped under it. |
| No parent | the story has no epic (`epicId: null`). |
| Points | `Story Points` if it is a finite number > 0, else `Story point estimate` if it is. Fractions round up (`0.5` → 1, `2.5` → 3). Empty, 0, negative, not a number or not finite (`1e309`) → **1**, counted in the report. |
| Placement | all stories in the backlog, ordered by `Rank` (a plain string comparison sorts Jira's rank values correctly). Rows with no rank go last, in file order. |
| Dependencies | `Outward issue link (Blocks)` on X naming Y → X blocks Y. `Inward issue link (Blocks)` on Y naming X → the same pair. Pairs are de-duplicated. A link to a ticket that was not imported, or from a ticket to itself, is dropped and counted. Other link types (Relates, Cloners, …) are ignored. |
| Settings | `createInitialState(nextMonday(today))` defaults, exactly as a blank plan. The plan name comes from the form, as today. |

### Cleaning imported text (David, 2026-12-07)

Story and epic titles are cleaned before use, because Jira text can carry characters that hide or disguise what is shown:

- Line breaks and tabs become a space. Other control characters (U+0000–U+001F, U+007F–U+009F) are removed.
- Zero-width and direction-override characters are removed: U+200B–U+200F, U+202A–U+202E, U+2060, U+2066–U+2069, U+061C, U+FEFF.
- Runs of whitespace collapse to one space, and the ends are trimmed.
- A title longer than **200 characters** (counted in code points, so emoji are never split) is cut to 199 characters plus `…`.
- A summary that is empty after cleaning makes the row incomplete (skipped and counted).
- Counted in the report: `text.cleaned` (titles that lost hidden characters) and `text.shortened`.

The app holds no AI and acts on no text, so no "prompt" detection is attempted: imported text is data, shown with `textContent`.

### Skipped rows

- An `Epic` row is never skipped by a parent rule. Its own `Parent` (an Initiative or similar) is ignored.
- Sub-tasks: an `Issue Type` matching `/sub-?task/i`, and nothing else. Plan has no level below a story.
- Above-epic rows: a non-epic row that is the `Parent` of an in-file `Epic` (proven above epic level, e.g. an Initiative) is skipped and counted.
- **Any other non-epic row whose `Parent` is an in-file non-epic row**: the hierarchy level isn't provable from the file (it could be a custom-named sub-task, or a ticket under a custom higher level). It is imported without an epic and counted as "parent not an epic", so the facilitator sees it and can delete it.
- Rows whose `Status category` is `Done`.
- Rows with an empty `Issue key`, `Issue id` or `Summary`, counted.
- A duplicate `Issue key` or `Issue id`: the first one wins, and the rest are counted.

### The report and the summary line

`report` lists the missing optional columns and counts: epics, stories, dependencies, sub-tasks skipped, done skipped, incomplete rows skipped, duplicates skipped, parents not in the export, parents not an epic, above-epic rows skipped, points defaulted to 1, points rounded, links dropped. Missing `Blocks` link columns are not reported: Jira only writes a link type's columns when the export contains such a link, so their absence means no dependencies were imported, not that the tickets have none. The line simply says "0 dependencies". The summary line renders the non-zero counts:

```
Jira: 5 epics · 38 stories · 3 dependencies
Skipped 2 sub-tasks · 1 story had no points, set to 1
```

If nothing importable remains (0 stories and 0 epics), the import fails: "That Jira export has no tickets to import."

### Errors

- A non-CSV `.csv` file or missing columns: "That file can't be used: this isn't a Jira CSV export."
- Creation failures: the existing `createErrorMessage` paths (the server still validates the document).

## "How to export from Jira" modal (David, 2026-12-07)

A **How to export from Jira** button sits in the hint line under the file picker. It opens a modal built with the existing `buildDialog` / `showDialog` shell (`public/js/modal-dialog.js`), the same one the Licence and Privacy pop-ups use. The content is trusted static HTML held in a module, as the licence text is. Images are **drawn illustrations** (David's choice): SVG files in `public/illos/`, in Sprintplan's palette, containing no real Jira data and no Atlassian logos.

Steps the modal covers:
1. **Mark the candidates.** Add a label (e.g. `PI-4`) to each candidate ticket **and its epic**, or note the ticket keys.
2. **Search with JQL.** Filters → Advanced issue search → switch to JQL. Paste one of these:
   - by label: `labels = "PI-4" ORDER BY Rank ASC`
   - by key: `key in (NOVA-101, NOVA-106, NOVA-107) ORDER BY Rank ASC`
   - by label, plus epics that aren't labelled: `labels = "PI-4" OR key in (NOVA-101, NOVA-102) ORDER BY Rank ASC`

   Each query has a **Copy** button (`navigator.clipboard`, with a "select and copy" fallback message, as the Facilitator links do).
3. **Optional:** save the filter, so next PI you only change the label.
4. **Export:** Export → **Export CSV (all fields)**.
5. **Back in Sprintplan:** choose the file. Tip: include the epics, or their stories land in "No epic".

Illustrations: one for the JQL search box (step 2), one for the Export menu (step 4), and one for the Sprintplan file picker with its summary line (step 5).

## Testing

- `tests/jira-csv.test.js` (node `--test`, pure module):
  - the parser edge cases;
  - each mapping row and skip rule above, mostly using the anonymised fixture `tests/fixtures/jira-cloud-pi-filter.csv` (45 rows, real Cloud header layout, invented content);
  - **the output passes `validatePlan`**.
- Expected fixture totals:
  - 5 epics;
- 6 stories reported as "parent not in the export", with no epic;
  - 38 stories;
  - 3 dependencies (106→107, 106→108, 111→112);
  - 2 sub-tasks skipped;
  - 1 link dropped (NOVA-113 ← NOVA-12, which is outside the file);
  - 0 points defaulted.
- An Epic whose `Parent` is an in-file Initiative: the Epic and its stories import normally, and the Initiative is skipped and counted.
- A higher-level parent and its child exported without any Epic, plus a custom-named sub-task under an in-file story: both import without an epic, counted as "parent not an epic"; nothing is called a sub-task.
- Submit while a CSV read is still pending: creation waits for that read, and never creates a blank plan or uses an earlier file.
- A ticket whose summary is HTML-like (`<img src=x onerror=alert(1)>`) is imported, and the summary line and the board backlog show it as text.
- **Stories without an epic (David's use-case).** After import they sit in the backlog's existing trailing "No epic" group (label unchanged). The team can either place one in a sprint as it is, or open it, use "+ New epic" in the story editor and save it into that new epic. Both use existing board features. The acceptance check imports the fixture and does both.
- One headless check of the splash: choose the fixture, read the summary line, create the plan, and see the epics and stories in the backlog.

## Left to the builder

- Internal structure of `jira-csv.js`, held to the standard's thresholds (30-line functions, cyclomatic 10).
- Exact CSS for the summary line, using the existing `lp-` splash styles.
- Where the export hint (below) sits on the splash.

## Calls I made (for David to check)

1. Done tickets are skipped.
2. Bugs, Tasks and Deployments become stories.
3. Sub-tasks are skipped.
4. Jira descriptions are not imported.
5. The issue key is prefixed to the story title.
6. Unpointed tickets get 1 point; fractions round up.
7. Only "Blocks" links become dependencies.
8. The `.csv` extension decides the route.
9. A one-line hint under the picker: "Jira: Filter → Export → CSV (all fields)".
10. A story whose epic isn't in the export arrives **without an epic** (counted, with a hint to include epics in the filter), rather than under an epic rebuilt from `Parent summary`. This was changed in the design-final debate: an absent parent's type can't be proven.
11. Missing optional columns are named in the summary line rather than failing the import.

Design-final TagTeam debate: agreed, `docs/debates/2026-12-07-design-final-jira-cloud-csv-import-into-a-new-plan.md`.
