# How-to sections on the three free tools' home pages

Date: 2026-12-08. Status: draft for David's approval.

## Intent

Promote the free tools and build the brand for the paid tools to come. This step adds practical depth to each home page now. Bylined guides, written from interviews with David, are a separate parked project (`project-seo-content-push`).

## Goals

- Add one unsigned how-to section to each home page, at whatever length the steps need (a rough editorial guide is 200–400 words; Google sets no word count) (sprintplan.uk, sprintpoker.uk, sprintretro.uk). It answers the "how do I run X" query in Scrum/Agile terms and leads into the tool.
- Add "Agile" and "Scrum" wording where it is missing: the meta/OG descriptions and a sentence of body copy. Titles and H1s stay as they are.
- Retro: add WebApplication JSON-LD, matching Plan and Poker.
- Poker: add `favicon.ico`. Retro already has a PNG fallback and Plan got one in #64.

## Non-goals

- No new pages, URLs or sitemap entries.
- No byline and no author page.
- No change to Raid, Signal or the Suite page.
- No restyle.
- Retro's two H2s for normally hidden screens ("Your board is ready", "Your boards") stay. They are working UI, and the gain is marginal.

## Anti-goals

- Never describe a feature a tool lacks. Retro has no voting and its columns are fixed, so its copy does not offer either.
- Never write it as David's first-hand experience. It is unsigned, generic good practice.

## Approaches considered

1. **A how-to section on each home page (chosen by David).** Adds depth to the existing home page with no new URL. The sections still need upkeep whenever a tool changes. Whether rankings move is measured in Search Console, not assumed.
2. A separate guide page per tool. Each could rank for its own query, but it is more to maintain and thin without David's experience. Deferred to the parked project.
3. Wording fixes only. Cheapest, but adds no depth.

## Placement and markup

Place the section after the existing "How it works" section and before "What is…"/FAQ/"More free tools". Markup is `<section class="lp-about" aria-labelledby="…">`, an `<h2>`, one lead paragraph, an `<ol>` whose items open with `<strong>`, and a closing paragraph that leads into the tool. Each repo uses its own landing CSS. Where a site has no `lp-about` rule (Poker), match its existing section styling. That is the builder's call.

## Copy (UK English; David edits before build)

### Sprintplan: "How to plan a quarter of sprints"

A quarterly plan works best when the team can see the whole horizon at once instead of one sprint at a time. It is also good preparation for a SAFe PI planning event. A simple way for a Scrum or Agile team to build one:

1. **Set the cadence.** Agree the start date and sprint length. With two-week sprints, a quarter is about six or seven sprints.
2. **Estimate capacity.** Start from the team's recent velocity, the average story points completed per sprint. Velocity is a forecast, not a promise, so hold back a buffer for holidays, support work and surprises.
3. **Bring in the backlog as epics.** Group stories under the epics they deliver, each estimated in story points. A quick round of planning poker on stories nobody has estimated yet brings hidden risk to the surface early.
4. **Fill sprints in priority order.** Place the most important epics first. Stop when a sprint reaches capacity rather than squeezing in one more story.
5. **Map dependencies.** Mark which stories block others, so a blocker never lands in a later sprint than the work that needs it.
6. **Treat it as a forecast.** Share the plan with stakeholders, then revisit it after every sprint as real velocity comes in.

Sprintplan does steps 1 to 5 on one shared board. Sprints appear from your dates, and capacity comes from your velocity less a buffer. Each sprint shows its load against that capacity, and over-commitment and dependency clashes are flagged as soon as a story is dropped. You can start from scratch or import a Jira filter export.

### Sprintpoker: "How to run planning poker"

Planning poker is a popular way for Scrum and Agile teams to size backlog items in story points. Everyone estimates in private and reveals at the same moment, which reduces anchoring on the first or loudest voice.

1. **Prepare the stories.** The Product Owner brings stories refined enough to discuss.
2. **Agree a reference story.** Pick a small, well-understood story the team calls a 2 or a 3, and size everything else relative to it.
3. **Read and question.** The Product Owner reads the story. The team asks questions until they understand the scope, not until every detail is settled.
4. **Vote in private.** Everyone picks a card at the same time. Use ? when you can't estimate yet.
5. **Reveal and hear the extremes.** The Facilitator reveals all votes together. If they differ, the highest and lowest voters explain their reasoning, because they have often spotted something the others missed.
6. **Re-vote and move on.** Vote again until the estimates are close enough to agree, then record the number. Timebox each story. One that won't converge usually needs splitting.

**Why Fibonacci?** The gaps grow with size (5, 8, 13) because bigger work is less certain, so arguing over 8 versus 9 is false precision. A 13 is a good prompt to ask whether the story could be split before it enters a sprint.

Sprintpoker runs this for you. The Facilitator creates a room and shares one link, everyone picks a card from the Fibonacci deck (0 to 13, plus ?) in private, and the Facilitator reveals all the votes at once.

### Sprintretro: "How to run a sprint retrospective"

A good Agile retrospective is short, feels safe and ends with actions someone owns. This structure fits a 45 to 60 minute retro for a two-week sprint:

1. **Set the stage.** Remind everyone the aim is to improve how the team works, not to judge anyone. Start by checking the actions from the last retro.
2. **Gather notes in silence.** For five to ten minutes everyone adds notes under keep doing, stop doing and start doing at the same time. Writing in silence gives quieter voices more room.
3. **Group the themes.** Move similar notes together, then pick the two or three themes that matter most to the team.
4. **Discuss causes, not symptoms.** Ask why each theme happened. Timebox each discussion so one topic doesn't take the whole meeting.
5. **Agree actions with owners.** Turn each theme into one specific action, small enough to finish next sprint, with a named owner.
6. **Follow up.** Open the next retro by reviewing these actions. An action nobody checks is only a wish.

Sprintretro gives you the keep/stop/start board, a timer for the silent writing and an actions column with owners. When you are done, the facilitator can export the notes and actions as CSV, or everything as JSON.

## Wording fixes

| Site | Field | Now | Proposed |
|---|---|---|---|
| Plan | meta/OG description | "Lay out epics and stories across sprints with your team on one shared board. No sign-up: …" | "Free quarterly sprint planning for Scrum and Agile teams. Lay out epics and stories across sprints on one shared board. No sign-up." |
| Poker | meta/OG/Twitter/JSON-LD description | "Free online planning poker for Scrum teams. …" | "Free online planning poker for Scrum and Agile teams. …" (rest unchanged) |
| Retro | meta/OG description | "A free online retrospective whiteboard for Scrum teams. …" | "A free online retrospective whiteboard for Scrum and Agile teams. …" (rest unchanged) |

## Delivery

- Wording is natural, with no repeated keyword insertion. No new HowTo or FAQ schema: Google retired HowTo rich results and restricted FAQ ones. Poker's existing FAQ markup stays as it is.
- Record a Search Console baseline (queries, impressions, clicks) for each site before deploy, and compare it after indexing. Ranking gains are not promised.
- Each repo's own CLAUDE.md conventions apply (for example Retro's session checks and session log).

- One PR per repo: plan, scrumpoker, retrospective.
- Gates: plan `npm test` + `typecheck`; scrumpoker `npm test` + the splash e2e specs; retrospective `npm run verify` + the splash e2e specs. The full e2e suite runs once per repo before merge.
- Check each home page headless at desktop and mobile widths: the rendered text, the create flow still works, heading order, canonical/meta tags, favicon responses, and that the Retro JSON-LD is valid and matches the visible content (Rich Results Test after deploy).
- One TagTeam stage-review covering all three PRs.
- David runs `deploy` per app, then Claude verifies the live pages.

## Left to the builder

The exact CSS for Poker's section, `id` names, and whether a short paragraph pointing back to the tool sits inside or after the list.
