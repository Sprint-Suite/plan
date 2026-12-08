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

Tasks 2 and 3 (Sprintpoker and Sprintretro) are in each repo's own `docs/superpowers/specs/2026-12-08-howto-section-design.md`.

### Task 4: Review, merge, deploy, verify

- [ ] **Step 1:** Run each repo's full e2e suite once (`npm run test:e2e` in Poker and Retro). Plan has no e2e suite. Expected: green.
- [ ] **Step 2:** Open one TagTeam stage-review covering the three branches. Answer every defect raised.
- [ ] **Step 3:** Push each branch and open a PR (`--repo Sprint-Suite/<repo>`) with the Search Console baseline in the PR description. Merge once David approves.
- [ ] **Step 4:** David runs `ssh ionos-deploy deploy plan`, then `scrumpoker`, then `retrospective`, one per message.
- [ ] **Step 5:** Verify each live page: the how-to heading is present, the descriptions are updated, `/favicon.ico` returns 200 on Poker, and the Retro JSON-LD passes the Rich Results Test (David pastes the URL into the test).
