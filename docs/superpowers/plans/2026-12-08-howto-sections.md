# How-to sections on the free tools' home pages: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** add the approved how-to section, the wording fixes and the small metadata gaps to the home pages of Sprintplan, Sprintpoker and Sprintretro.

**Architecture:** static HTML and CSS edits, one repo per task. Each repo gets its own feature branch and PR. No new pages and no JavaScript.

**Tech Stack:** plain HTML/CSS. Tests per repo: node:test (all three) and Playwright e2e (Poker, Retro).

**Spec:** `docs/superpowers/specs/2026-12-08-howto-sections-design.md` (approved by David; design-final TagTeam agreed). Its **Copy** section is the exact text. Copy it verbatim, converting `**bold**` to `<strong>`.

## Global Constraints

- Copy is verbatim from the spec. No extra keywords. Titles and H1s are unchanged.
- Place the section after the existing "How it works" section and before "What is…"/FAQ/"More free tools". Markup: `<section class="lp-about" aria-labelledby="howto-title">`, an `<h2 id="howto-title">`, a lead `<p>`, an `<ol class="lp-howto">` of `<li><strong>Lead.</strong> text</li>`, then the closing paragraph(s).
- No new HowTo or FAQ schema. Poker's existing FAQPage markup stays as it is.
- Each repo follows its own `CLAUDE.md`, including Retro's session checks and session log.
- Before deploy, record each site's Search Console baseline (queries, impressions, clicks for the last 28 days) in the PR description. David reads the figures out, because Claude has no Search Console access.

## Review Focus

1. **Mobile, 375 px wide:** the numbered list must wrap cleanly, with no overflow or overlap with the create panel. Check with a headless screenshot in each task.
2. **The create flow still works** after the insertion. Each repo's existing splash e2e/unit tests cover this and must stay green.
3. **Heading order:** the new H2 sits between existing H2s and no H3 is orphaned. Check visually in the screenshot.
4. **Retro JSON-LD must match the visible page:** name "Sprintretro", price 0. Pinned by a test in Task 3.
5. **Poker's description is stated in four places** (meta, og, twitter, JSON-LD). All four must change together. Pinned by a test in Task 2.

---

### Task 1: Sprintplan (`/var/www/plan`, branch `feat/howto-section`)

**Files:**
- Modify: `public/index.html`: add the section after the `how-title` section. Change `<meta name="description">` and `og:description` to: `Free quarterly sprint planning for Scrum and Agile teams. Lay out epics and stories across sprints on one shared board. No sign-up.`
- Modify: `public/css/landing.css`: add an `.landing .lp-howto` list rule next to the existing `.lp-about` rules (decimal markers, spacing matching `.lp-about p`).
- Test: `tests/seo.test.js`

- [ ] **Step 1: Write the failing test** in `tests/seo.test.js`: `test("the splash carries the quarterly planning how-to", …)`. It asserts that the body of `/` matches `/<h2 id="howto-title">How to plan a quarter of sprints<\/h2>/`, and matches `/content="Free quarterly sprint planning for Scrum and Agile teams\./`.
- [ ] **Step 2: Run** `node --test tests/seo.test.js`. Expected: 1 failure.
- [ ] **Step 3: Implement** the HTML and CSS above.
- [ ] **Step 4: Run** `npm test`, then `npm run typecheck`. Expected: all tests pass and typecheck exits 0.
- [ ] **Step 5: Screenshot** `/` at 1280 and 375 px wide using the Playwright recipe in memory (`dev-env-verification`). Inspect both for the Review Focus 1 and 3 checks.
- [ ] **Step 6: Commit:** `feat(seo): quarterly planning how-to section on the splash`.

### Task 2: Sprintpoker (`/var/www/scrumpoker`, branch `feat/howto-section`)

**Files:**
- Modify: `public/index.html`: add the section after the `lp-steps` ("How it works") section and before `lp-faq`. Include the "Why Fibonacci?" paragraph and the closing paragraph. In all four description strings (meta, og, twitter, JSON-LD), change `for Scrum teams.` to `for Scrum and Agile teams.`. Add `<link rel="icon" href="/favicon.ico" sizes="32x32">` before the SVG icon link.
- Create: `public/favicon.ico`: 16, 32 and 48 px PNG-in-ICO rendered from `public/favicon.svg` (the same method as plan PR #64).
- Modify: `public/css/landing.css`: style the section to match `.lp-steps`/`.lp-faq` (the H2 size rule on line 114 is extended to `.lp-about h2`).
- Test: `tests/http-app.test.js`, `tests/e2e/splash.spec.js`

- [ ] **Step 1: Write the failing tests.** In `http-app.test.js`, `test('GET /favicon.ico serves the icon')` asserts a 200 status and `content-type` matching `/icon/`. In `splash.spec.js`, `test('the splash shows the planning poker how-to and every description names Scrum and Agile teams')` asserts that the heading `How to run planning poker` is visible. It also asserts that the meta description, og:description, twitter:description and the JSON-LD WebApplication `description` each contain `for Scrum and Agile teams.`.
- [ ] **Step 2: Run** `npm test` and `npx playwright test tests/e2e/splash.spec.js`. Expected: the new tests fail.
- [ ] **Step 3: Implement** the files above.
- [ ] **Step 4: Run** `npm test` and the splash spec. Expected: all pass.
- [ ] **Step 5: Screenshot** at 1280 and 375 px wide, and check Review Focus 1 and 3.
- [ ] **Step 6: Commit:** `feat(seo): planning poker how-to section, Agile wording, favicon.ico`.

### Task 3: Sprintretro (`/var/www/retrospective`, branch `feat/howto-section`)

**Files:**
- Modify: `public/index.html`: add the section after the `how-title` section and before `what-title`. In the meta and og descriptions, change `for Scrum teams.` to `for Scrum and Agile teams.`. Add a `<script type="application/ld+json">` WebApplication block matching Plan's: name `Sprintretro`, url `https://sprintretro.uk/`, `applicationCategory` `BusinessApplication`, `operatingSystem` `Any`, and offers price `0` GBP. Its description is the new meta description.
- Modify: `public/css/board.css`: add an `.landing .lp-howto` list rule next to the `.lp-about` rules.
- Test: `tests/e2e/splash.spec.js`

- [ ] **Step 1: Write the failing test** `test('the splash shows the retrospective how-to and valid WebApplication data')`. It asserts that the heading `How to run a sprint retrospective` is visible. It also asserts that the JSON-LD parses, has `@type` `WebApplication`, name `Sprintretro` and `offers.price` `"0"`, and that its description equals the meta description content.
- [ ] **Step 2: Run** `npx playwright test tests/e2e/splash.spec.js`. Expected: the new test fails.
- [ ] **Step 3: Implement** the files above. Format with prettier.
- [ ] **Step 4: Run** `npm run verify` and the splash spec. Expected: all pass, including eslint, prettier, coverage and the jscpd duplication check under 3%.
- [ ] **Step 5: Screenshot** at 1280 and 375 px wide, and check Review Focus 1 and 3.
- [ ] **Step 6: Commit:** `feat(seo): retrospective how-to section, Agile wording, WebApplication data`.

### Task 4: Review, merge, deploy, verify

- [ ] **Step 1:** Run each repo's full e2e suite once (`npm run test:e2e` in Poker and Retro). Plan has no e2e suite. Expected: green.
- [ ] **Step 2:** Open one TagTeam stage-review covering the three branches. Answer every defect raised.
- [ ] **Step 3:** Push each branch and open a PR (`--repo Sprint-Suite/<repo>`) with the Search Console baseline in the PR description. Merge once David approves.
- [ ] **Step 4:** David runs `ssh ionos-deploy deploy plan`, then `scrumpoker`, then `retrospective`, one per message.
- [ ] **Step 5:** Verify each live page: the how-to heading is present, the descriptions are updated, `/favicon.ico` returns 200 on Poker, and the Retro JSON-LD passes the Rich Results Test (David pastes the URL into the test).
