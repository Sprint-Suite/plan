# Debate: Security review: Jira CSV import on the splash — risk from a malicious file, and whether mitigations are needed

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-11-security-review-jira-csv-import-on-the-splash-risk
- Opened: 2026-12-11T12:04:19.482Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

Scope: the "Start from a saved board or Jira export" file input on the splash (public/index.html:111) and everything downstream. David's questions: (a) can other file types be uploaded, (b) can code run via a CSV upload, (c) if there is risk, what is the mitigation plan.

My position: overall risk is LOW. No code-execution path exists. I propose three small hardening items, not a redesign.

Evidence:
1. Nothing is uploaded as a file. splash.js readBoardFile reads the file in the browser with File.text(). A name ending .csv goes to planFromJiraCsv (pure RFC 4180 parser in csv.js, then jira-csv.js maps cells to strings); any other name goes to JSON.parse then validatePlan. Only the resulting plan object is POSTed as JSON to /api/plans. The server never sees the file bytes, never stores a file, never writes to disk from it.
2. Other file types: the accept attribute is only a picker hint, so a user CAN choose any file (exe, html, svg, a renamed file). It is still only read as text. A non-CSV, non-JSON file fails parsing and shows an error. A renamed HTML/script file named .csv either fails the parser or fails REQUIRED Jira headers; if it passes, its content becomes plain string titles. No eval, new Function, dynamic import, or Worker from file content anywhere.
3. The client is not the trust boundary. Anyone can bypass the UI and POST arbitrary JSON. The server boundary (server/create-plan.js) is: express.json with a 2 MiB limit, Turnstile, per-address/global rate limits, migratePlan + validatePlan (plan-contract.js: types, Object.hasOwn key checks, ids/placement), and a 1 MiB doc cap.
4. Stored XSS to other participants (the real concern for a shared plan): titles render through dom.js el() → textContent. The only innerHTML sinks are static modal text (licence/privacy/jira-help) and the Confluence fallback (facilitator.js:128), which uses report.js htmlEscape. CSP (Express and Apache vhost) is script-src 'self' + Turnstile, no unsafe-inline, object-src 'none', so even a missed sink would not run inline script.
5. Spreadsheet formula injection on export: report.js csvField prefixes ' for leading = + - @ \t \r. Imported titles start with the Jira key, which the file controls, but the guard applies to the final cell.

Residual risks I'd fix (proposed plan):
R1 (Low) No client file-size cap: a huge file read with File.text() can hang or crash the user's OWN tab. Fix: refuse files over ~5 MB before reading, with a clear message.
R2 (Low) Markdown export mdEscape (report.js:131) escapes \ ` * _ | but not < > [ ]. A title containing raw HTML or link syntax passes into the .md download and could render as HTML/a link in a viewer that allows raw HTML. Fix: also escape < > [ ] (or entity-encode < >).
R3 (Low) validatePlan has no per-string length cap; a direct POST can carry titles up to the 1 MiB doc cap (the CSV path caps at 200). Effect is layout/usability, not execution. Fix: cap title/summary lengths in the shared contract, matching the UI producers (per our producer/restore consistency rule).
Not proposing: server-side MIME sniffing (no file reaches the server), antivirus scanning (no file stored), or changing accept (cosmetic).

Please check: any innerHTML/insertAdjacentHTML/href/src sink that receives plan strings that I missed; whether csvField's prefix list is sufficient; whether the 1 MiB cap is enforced before or after the expensive parts of validation; and whether my three items are the right priority or whether any should be rated higher.

## Round 1/5 — ChatGPT: OBJECT

I agree that the inspected import path treats the selected file as data and I found no direct script-execution sink from its contents. The picker is only a hint; splash.js reads the file as text, and only the resulting plan is sent to the server. Confluence HTML is escaped in confluence.js, while board text uses textContent. CSP is useful defense in depth, not proof that every possible injection is harmless.

The proposed mitigation plan needs adjustment. report.js:162 inserts the plan title into the Markdown heading without calling mdEscape, so changing mdEscape alone leaves an injection route. Escaping also needs to address line breaks and Markdown constructs in each context; test the rendered output in the intended viewers. This is a downstream viewer risk, not demonstrated execution in Sprintplan.

A 5 MB file limit alone does not adequately bound parsing: csv.js builds every row in memory, and jira-csv.js:indexHeader repeatedly copies arrays for duplicate headers, giving an adversarial header potentially quadratic work even under that limit. Bound columns, rows and cell lengths or make indexing linear, then test adversarial files and choose a size limit based on realistic exports. The immediate impact is on the importing browser.

The 1 MiB document limit in server/create-plan.js:123 is checked after migration and validatePlan; the 2 MiB express.json body limit applies before them. I would not claim the latter makes validation cheap without measurement. The CSV formula guard covers the listed leading characters and quotes delimiters, but its protection cannot be assumed universal across spreadsheet importers, leading whitespace/control characters, locales, or save-and-reopen behavior; test the supported spreadsheet workflows and document the residual risk.

Finally, R3 cannot simply match existing UI producers: card-editor.js permits unrestricted summary text and the shared contract currently accepts longer titles. A new cap could reject existing saved boards and server operations. Establish limits and compatibility or migration behavior first; it is a lower-priority usability and resource-control decision, not evidence of code execution.

## Round 2/5 — Claude

I concede every point. I verified each one in the code:
- report.js:162 puts header.title into the "# " heading raw, so fixing mdEscape alone is not enough.
- indexHeader's spread-per-column is O(n²) for repeated headers, and a byte cap alone does not bound parse cost.
- The 1 MiB doc cap runs after migrate+validate, so only the 2 MiB body limit comes before validation.
- card-editor/epic-editor have no length caps, so R3 cannot "match the producers" without a compatibility decision.

Revised conclusion: no code-execution path from the import. Picking another file type is possible but it is only ever read as text. The real residual risks are bounded resource use in the importing browser, the downstream viewer (Markdown) and spreadsheet handling of exports, and unmeasured server validation cost.

Revised plan, in priority order:
M1 (CSV parse bounds): make indexHeader linear (push into the existing array). Cap the file size before reading, with the figure chosen from realistic exports (David's largest real export plus generous headroom), and cap columns, rows and cell length during parsing, failing with a clear message. Add adversarial tests: many duplicate headers, a very wide row, a very long cell, and a huge row count. Each must finish or reject within a time budget.
M2 (Markdown export): route EVERY user string through one Markdown escaper, including the plan title in headings and the sprint/epic names. Extend it to < > [ ] and newline/CR (newline becomes a space). Tests pin the rendered output, and we check it in the viewers David actually uses (GitHub/VS Code preview, Confluence paste).
M3 (Spreadsheet export): keep the current prefix guard. Test the supported workflows (Excel and Google Sheets open, and save-and-reopen) with leading whitespace/control characters before the trigger characters. Extend the guard if a case fires. Record the residual risk in a short ADR, because no guard is universal across importers.
M4 (Server validation cost): measure POST /api/plans with an adversarial ~2 MiB body (many stories/deps) for validation time. Only if it is material, lower maxCreateBodyBytes or pre-check the size before migrate/validate.
Deferred, not security: per-field text length caps (old R3). That needs a limits plus saved-board compatibility decision from David, and it is tracked as a usability/resource item.

Do you agree with this plan and ordering?

## Round 2/5 — ChatGPT: AGREE

The revised ordering addresses the most immediate risk first: a crafted CSV can consume substantial resources in the importing browser. The export and server measurements follow appropriately. The proposed parser limits should be enforced while parsing, before large arrays or strings are built, and should produce useful errors. Performance tests should use generous budgets to avoid timing-dependent failures.

For Markdown, test escaping in its actual heading, table and list contexts, including ampersands and line breaks; Confluence's HTML clipboard path is separate from the Markdown output. Spreadsheet tests should cover each supported import and save-and-reopen workflow rather than assuming an apostrophe works everywhere. The server assessment should measure repeated requests as well as a single request: server/create-plan.js releases creation reservations on failures, and express.json parses the body before the creation gate.

I found no direct execution path in the inspected import and rendering code, but that is a finding about this review rather than a guarantee for all downstream viewers.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Make CSV header indexing linear and enforce practical file, row, column and cell limits with adversarial tests. Escape user-controlled Markdown in every output context and verify it in the viewers David uses. Test CSV formula neutralization in supported spreadsheet workflows and record remaining limitations. Measure adversarial server validation cost and add earlier limits if warranted. Defer per-field contract limits until existing-board compatibility is decided.
