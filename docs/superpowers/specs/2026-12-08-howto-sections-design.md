# How-to section on the Sprintplan home page

Date: 2026-12-08. Status: approved by David. The copy is final.

## Shared decisions (all three free tools)

This is one of three sibling changes. Sprintplan, Sprintpoker and Sprintretro each carry their own copy of this document in their own repo. The design-final TagTeam debate covering all three is in the plan repo: `docs/debates/2026-12-08-design-final-unsigned-how-to-sections-on-the-plan.md`.

- **Intent:** promote the free tools and build the brand ahead of paid tools later. Each tool's home page promotes itself. Bylined guides from interviews with David are a separate, parked project.
- **Approach (chosen by David):** one unsigned how-to section on the existing home page. The alternatives were a separate guide page (deferred) and wording fixes only (too thin).
- **Non-goals:** no new pages or URLs, no byline, no restyle, titles and H1s unchanged, no new HowTo or FAQ schema.
- **Anti-goals:** never describe a feature the tool lacks, and never write it as David's first-hand experience.
- **Placement and markup:** after "How it works", before "What is…"/FAQ/"More free tools". Markup is `<section class="lp-about" aria-labelledby="howto-title">`, an `<h2 id="howto-title">`, a lead `<p>`, an `<ol class="lp-howto">` of `<li><strong>Lead.</strong> text</li>`, then the closing paragraph(s).
- **Measurement:** record a Search Console baseline (queries, impressions and clicks over 28 days) in the PR before deploy, and compare it after indexing. No ranking gain is promised.
- **Delivery:** one PR per repo. Run the repo's gate and the splash e2e tests, take headless screenshots at 1280 and 375 px wide, and run one TagTeam stage-review across the three PRs. David deploys, then Claude verifies the live page.

## Sprintplan: copy

A quarterly plan works best when the team can see the whole horizon at once instead of one sprint at a time. It is also good preparation for a SAFe PI planning event. A simple way for a Scrum or Agile team to build one:

1. **Set the cadence.** Agree the start date and sprint length. With two-week sprints, a quarter is about six or seven sprints.
2. **Estimate capacity.** Start from the team's recent velocity, the average story points completed per sprint. Velocity is a forecast, not a promise, so hold back a buffer for holidays, support work and surprises.
3. **Bring in the backlog as epics.** Group stories under the epics they deliver, each estimated in story points. A quick round of planning poker on stories nobody has estimated yet brings hidden risk to the surface early.
4. **Fill sprints in priority order.** Place the most important epics first. Stop when a sprint reaches capacity rather than squeezing in one more story.
5. **Map dependencies.** Mark which stories block others, so a blocker never lands in a later sprint than the work that needs it.
6. **Treat it as a forecast.** Share the plan with stakeholders, then revisit it after every sprint as real velocity comes in.

Sprintplan does steps 1 to 5 on one shared board. Sprints appear from your dates, and capacity comes from your velocity less a buffer. Each sprint shows its load against that capacity, and over-commitment is flagged as soon as a story is dropped, as is a dependency clash between two stories already in sprints. You can start from scratch or import a Jira filter export.

## Sprintplan: wording and metadata

| Site | Field | Now | Proposed |
|---|---|---|---|
| Plan | meta/OG description | "Lay out epics and stories across sprints with your team on one shared board. No sign-up: …" | "Free quarterly sprint planning for Scrum and Agile teams. Lay out epics and stories across sprints on one shared board. No sign-up." |
