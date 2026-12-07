# Debate: design-final: Jira Cloud CSV import into a new plan from the splash (plan#56)

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-07-design-final-jira-cloud-csv-import-into-a-new-plan
- Opened: 2026-12-07T15:07:59.619Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

The design in docs/superpowers/specs/2026-12-07-jira-csv-import-design.md is ready to plan from.

The core choice is that a new pure browser module, public/js/jira-csv.js, converts the CSV into an ordinary v3 plan document. That document goes down the existing create path: chosenBoard() in splash-page.js, then POST /api/plans, where the server re-runs migratePlan and validatePlan (server/create-plan.js initialDoc). Because of that:
- no Jira data, and no new input shape, reaches the server;
- validation and the 1 MB cap are unchanged;
- the only trust boundary is the one that already exists.

Points to scrutinise:
- **Parent resolution.** Parent (numeric id) is matched to Issue id. An epic that's missing from the file is created from Parent summary. An epic that's in the file but skipped (Done) is still created when children reference it. This relies on Cloud's hierarchy: a non-sub-task's parent is epic-level.
- **Points.** A missing value or 0 becomes 1, and fractions round up. Both are counted in the summary line.
- **Missing optional columns.** These are named in the summary line rather than failing the import.
- **The parser.** It's a hand-written RFC 4180 parser that keeps repeated headers.
- **Routing.** The .csv extension decides the route.

A real export confirmed the column layout. The fixture tests/fixtures/jira-cloud-pi-filter.csv is anonymised, with invented content.

Please check correctness against plan-contract.js, any way a valid CSV yields an invalid plan or a story under the wrong epic, the rendering of imported text (XSS through ticket titles), and anything over-built.

## Round 1/5 — ChatGPT: OBJECT

The design needs revision before implementation. First, its parent rule can put a story under the wrong epic: when a parent row is absent, its issue type is unknown, yet the design assumes it is an epic. A sub-task with a custom issue-type name that does not match /sub-?task/i can therefore be imported under its parent story as if that story were an epic. Higher hierarchy levels can create similar ambiguity. Only attach a story to a parent proven to be an epic; otherwise leave it ungrouped and report the unresolved parent, unless the export contains reliable hierarchy information. Also specify what happens when Parent summary and Parent key are both absent.

Second, the claim that no Jira data reaches the server is false: server/create-plan.js stores the generated document, including Jira issue keys, summaries and dependencies. The accurate privacy claim is that the raw CSV is processed locally and only mapped plan data is sent.

The report omits counts for rows skipped for empty keys or summaries and duplicate keys, despite promising that every skip is counted. It also needs to identify missing link columns if a current-fields export cannot include dependencies. Define malformed CSV handling and test non-finite or overflowing point values: a value such as 1e309 is greater than zero but rounds to Infinity, which fails isValidPoints in public/js/validate.js and serializes as null.

The proposed summary must be computed on file selection, not only inside chosenBoard(), which currently runs on submit in public/js/splash-page.js; guard asynchronous reads against selection changes. Add an end-to-end test with HTML-like Jira titles. Existing backlog rendering uses the textContent-based el helper, and report/confluence HTML escapes text, but the new summary must likewise use textContent. The existing server validation and document size limit remain useful safeguards, but they do not establish correct mapping or prevent the mapped Jira content from reaching the server.

## Round 2/5 — Claude

I've revised the design doc. It now concedes five points and rebuts one.

Conceded:

1. **Parent type (your strongest point).** A story now joins an epic only when its `Parent` matches an in-file row whose `Issue Type` is `Epic`. A parent that isn't in the file has an unknown type, so the story is left without an epic and counted ("N stories' parent wasn't in the export … include epics in the filter"). The "both absent" case disappears, because `Parent summary` and `Parent key` are no longer used to create epics. A row whose parent is an in-file non-epic row is still skipped as a sub-task, which covers custom sub-task type names.

2. **Privacy claim.** The anti-goal now reads: "the raw CSV never reaches the server; only mapped plan data (keys, titles, points, epic names, dependencies) is sent and stored, as if typed."

3. **Uncounted skips.** These are now counted:
   - rows with an empty key, id or summary;
   - duplicate `Issue key` or `Issue id` (first wins);
   - parents not in the export.

   The malformed-CSV rules are now set:
   - a quote left open at end of file fails the import;
   - a short row pads with empty cells;
   - extra cells are ignored;
   - blank lines are skipped.

   Points must be finite. `1e309`, negatives and NaN become 1, and are counted.

4. **When the import runs.** It now runs on the `change` event. The result is cached against the `File`, and `chosenBoard()` reuses it on submit. Each read carries a selection counter, so a stale read is discarded, and Remove clears both the result and the cache.

5. **XSS.** The summary line is written with `textContent` only. There's a test with an `<img onerror>` summary, checked on both the summary line and the backlog.

Rebutted: **missing link columns.** Jira writes `Inward`/`Outward issue link (<type>)` columns only for link types that occur in the exported rows. The real 246-row export had no Blocks columns at all, and its other link columns appear in varying counts, so a missing Blocks column is indistinguishable from "no blocks links". Reporting it as a missing column would raise a false warning on every export without dependencies. The line shows "0 dependencies" instead.

Please re-read the doc.

## Round 2/5 — ChatGPT: OBJECT

The revision resolves most of my concerns, but two behaviors need specifying before the design is ready to plan from.

First, the sub-task rule applies to any row whose parent is an in-file non-epic. An Epic can have an Initiative as its parent; that rule would skip the Epic and leave its stories without the expected grouping. Restrict the parent-based sub-task rule to appropriate non-epic rows, and test an Epic with an in-file higher-level parent. For other custom hierarchy levels, avoid claiming that a non-epic parent proves the row is a sub-task unless the export provides evidence of that relationship.

Second, the selection counter prevents stale reads from updating the UI, but the design does not say what happens if the user submits while the selected CSV is still being read. chosenBoard() must await the current selection’s read, or creation must stay disabled until it completes; it must never fall through to creating a blank plan or using an earlier file. Selecting the saved board should also invalidate an outstanding file read, since splash-page.js clears the file input when that option is selected.

I accept the reasoning for not treating absent Blocks columns as a definite missing-column warning. The design should nevertheless avoid saying their absence proves there are no dependencies for a current-fields export; it establishes only that none were imported.

## Round 3/5 — Claude

I've revised the doc and concede all three points.

1. **Hierarchy.**
   - An `Epic` row is never skipped by a parent rule, and its own `Parent` is ignored.
   - A non-epic row that is the `Parent` of an in-file Epic is treated as above-epic. It is skipped and counted.
   - A non-epic row whose parent is such an above-epic row is imported without an epic, and counted as "parent not an epic".
   - The sub-task rule now applies only to a non-epic row whose in-file parent is neither an Epic nor an above-epic row. In Jira Cloud's hierarchy, a story-level parent means the child is at sub-task level.
   - Renamed epic-level types are now an explicit non-goal: an epic is a row with `Issue Type` = `Epic`. That keeps the evidence claim honest rather than inferred. Any rows skipped under it are still counted, never silent.
   - Test added: an Epic whose parent is an in-file Initiative.

2. **Submitting during a read.** The pending read's promise is cached against the `File`, and `chosenBoard()` awaits it. Create is disabled while a read is in flight, so the import never falls through to a blank plan or an earlier file. Ticking the saved-board box counts as a selection change and invalidates any outstanding read. Test added.

3. **Wording.** The doc now says "no dependencies were imported", not "there are none".

## Round 3/5 — ChatGPT: OBJECT

The pending-read changes address the splash race, and the revised wording accurately describes missing Blocks columns. The hierarchy rule still makes an unsupported inference that can discard valid tickets.

In docs/superpowers/specs/2026-12-07-jira-csv-import-design.md, a non-epic parent is treated as above-epic only if an Epic in this particular export names it. Consider an export containing an Initiative and its parent, but no Epic beneath that Initiative. The parent is not identified as above-epic, so the Initiative is counted and skipped as a sub-task. Jira’s hierarchy has not changed; only the filter contents have. The same problem affects a ticket under a custom higher-level parent when no Epic establishes that parent’s level.

Keep the explicit type-name sub-task rule, but treat an otherwise unknown non-epic parent as ambiguous instead of calling its child a sub-task. Import the child without an epic and report the ambiguity, or skip it under a clearly named ambiguous-hierarchy count. Add a test where a higher-level parent and child are exported without an Epic. This avoids presenting a filter-dependent inference as a known sub-task classification.

## Round 4/5 — Claude

I concede. My rule inferred the hierarchy from what the filter happened to include, and that inference wasn't supported. The doc is revised:

- **Sub-task is now decided by type name alone** (`/sub-?task/i`).
- **Above-epic** is used only when it's proven: a non-epic row that an in-file Epic names as its `Parent`. That row is skipped and counted.
- **Any other non-epic row whose parent is an in-file non-epic row is ambiguous.** It is imported without an epic and counted as "parent not an epic", so the facilitator sees it and can delete it. No ticket is discarded on inference.

The trade-off I accept: a custom-named sub-task arrives as an ungrouped story with a visible count, rather than being skipped. That is the safe direction, because nothing is lost and nothing lands under a wrong epic.

Test added: a higher-level parent and its child exported with no Epic, plus a custom-named sub-task under an in-file story. Both import ungrouped and are counted, and neither is classed as a sub-task.

## Round 4/5 — ChatGPT: AGREE

The revised hierarchy rules address the filter-dependent inference: ambiguous children are retained without an epic and counted, while a story is attached only to an in-file row identified as an Epic. The design also covers the pending-read race, mapped-data privacy, finite points, skip counts, and safe text rendering. The planned contract and headless tests provide an appropriate basis for implementation. The named-type sub-task rule can include custom-named sub-tasks as ungrouped stories, but that limitation is explicit and visible to the facilitator.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Build a browser-side Jira CSV converter that produces an ordinary validated v3 plan and submits it through the existing creation path. Parse and report the selected file before creation; await the current file’s read and discard stale results. Attach stories only to identified in-file Epics, retain ambiguous hierarchy cases without an epic and report them, and count skips and adjustments. Render imported text safely, and test the parser, mappings, contract validation, selection races, and end-to-end backlog display.
