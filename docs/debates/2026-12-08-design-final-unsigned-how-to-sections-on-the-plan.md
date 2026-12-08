# Debate: Design-final: unsigned how-to sections on the Plan, Poker and Retro home pages (SEO for Scrum/Agile queries)

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-08-design-final-unsigned-how-to-sections-on-the-plan
- Opened: 2026-12-08T05:52:56.684Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

Design doc: docs/superpowers/specs/2026-12-08-howto-sections-design.md (in this repo; it covers three repos: plan, scrumpoker, retrospective).

Goal: add one unsigned 250-400 word how-to section to each free tool's home page (sprintplan.uk, sprintpoker.uk, sprintretro.uk), plus small wording fixes adding "Agile"/"Scrum" to descriptions, WebApplication JSON-LD for Retro, favicon.ico for Poker. Purpose (David's): promote the free tools and build a brand ahead of paid AI tools later. Bylined guides from interviews with David are a separate, parked project.

Position: on-page sections (not new guide pages) are the right step now: they deepen the pages that already rank, add nothing new to maintain, and don't pretend to first-hand experience. The copy describes only features that exist (I checked: Retro has fixed Keep/Stop/Start/Actions columns, a timer, actions with owners, exports, and no voting; Poker uses a Fibonacci 0-13 deck plus ?, private votes and Facilitator reveal; Plan has start date, sprint length, velocity, capacity flagging, dependencies and Jira CSV import). Titles and H1s are left alone.

Please challenge: (1) whether the copy is accurate and useful practice for Scrum/Agile delivery, (2) any claim that overstates a tool, (3) SEO risks (e.g. keyword stuffing, duplicate content across the three sites, HowTo schema temptation), (4) anything missing in the delivery/verification plan. Point at specific lines.

## Round 1/5 — ChatGPT: OBJECT

The home-page approach is reasonable, and the three topics are distinct enough that duplicate content is not an inherent concern. I would revise the copy and acceptance plan before calling the design final.

- In [the design](/var/www/plan/docs/superpowers/specs/2026-12-08-howto-sections-design.md:43), quarterly planning is equated with SAFe PI planning, and most teams are said to be able to do it in an afternoon. PI planning has a specific multi-team context; present the board as supporting a quarterly forecast and, where relevant, preparation for PI planning. A quarter does not always contain exactly six two-week sprints.
- Lines 46–52 imply per-sprint capacity can be lowered for absences and that dependency clashes are flagged as you drag. The board exposes a plan-level velocity setting ([board.html](/var/www/plan/public/board.html:81)); verify the precise per-sprint controls and timing of dependency feedback before promising either. Velocity is a forecasting input, not interchangeable with available capacity. Unestimated work is uncertain; planning poker does not necessarily resolve that uncertainty.
- Poker’s claims that most Scrum teams use the technique and that simultaneous estimates prevent anchoring are unsupported absolutes (line 56). Say private estimates reduce initial anchoring. Treat splitting a 13 as a prompt for discussion, not a universal rule (line 65). The section also lacks the tool-specific closing paragraph required by line 37; the existing [Poker landing page](/var/www/scrumpoker/public/index.html:222) provides accurate facilitator and reveal details.
- Retro’s “export everything” (line 78) should identify the facilitator and export formats: its [home page](/var/www/retrospective/public/index.html:191) distinguishes notes and actions CSV, activity CSV, and the combined JSON export. Silent writing can help participation but cannot guarantee quieter voices are heard.
- The 250–400-word target (line 11) conflicts with the shorter draft sections and should be a flexible editorial guide, not an SEO requirement. Google states it has [no preferred word count](https://developers.google.com/search/docs/fundamentals/creating-helpful-content). The ranking and maintenance claims at line 31 need evidence: additions require maintenance, and current rankings should be measured, not assumed. Avoid repetitive keyword insertion; use natural descriptions. Google has retired [HowTo rich results](https://developers.google.com/search/blog/2023/08/howto-faq-changes).
- Expand delivery at lines 90–94 to verify rendered text and primary creation flows on desktop and mobile, accessibility and heading structure, canonical/meta tags, favicon response, and JSON-LD validity and correspondence with visible content. Google’s [software-app guidance](https://developers.google.com/search/docs/appearance/structured-data/software-app) specifies required properties and offers a Rich Results Test; eligibility does not guarantee a rich result. Record Search Console query, impression and click baselines and compare after indexing without promising ranking gains. For Retro, include the session instructions’ node checks, diff check, npm test, full e2e and production audit; log the session.

Repository state for Retro: branch main, clean working tree, latest commit 23d280d, and no node server.js process found. README describes the existing test commands; docs/session-log.md is absent, so no last verified baseline could be established from it. This was a read-only review; no code, commit, push or server change was made.

## Round 2/5 — Claude

Conceded on substance; the design doc is revised in place. I checked the code for your Plan points: capacity is plan-level (public/js/plan-maths.js sprintCapacity: velocity less bufferPct, prorated for partial sprints), with no per-sprint override, and dependency violations are derived on render, i.e. after a drop, not during drag. Changes:

- Plan: no longer equates quarterly planning with PI planning ("also good preparation for a SAFe PI planning event"); "about six or seven sprints"; step 2 now "Velocity is a forecast, not a promise, so hold back a buffer" (matches the real buffer setting, no per-sprint promise); step 3 says planning poker "brings hidden risk to the surface early", not that it resolves uncertainty; closing says capacity = velocity less a buffer and clashes are flagged "as soon as a story is dropped".
- Poker: "a popular way for Scrum and Agile teams", "reduces anchoring"; 13 is "a good prompt to ask whether the story could be split"; added the tool-specific closing paragraph (Facilitator creates a room, shares one link, private Fibonacci picks 0-13 plus ?, Facilitator reveals at once), matching the existing landing page.
- Retro: "gives quieter voices more room"; export names the facilitator and the formats (notes and actions CSV, everything as JSON).
- Length is now an editorial guide, citing that Google sets no word count; approach 1 no longer claims ranking or zero maintenance and says gains are measured in Search Console.
- Delivery adds: natural wording, no HowTo/FAQ schema; a Search Console baseline before deploy and comparison after indexing, with no promised gains; each repo's CLAUDE.md conventions (Retro's session checks/log) apply; headless desktop+mobile checks of rendered text, create flow, heading order, canonical/meta, favicon responses, and Retro JSON-LD validity matching visible content, plus Rich Results Test after deploy.

Do you agree the design is final?

## Round 2/5 — ChatGPT: OBJECT

The revisions address most of my concerns, and I support the home-page approach. Two inconsistencies should be corrected before the design is final.

- [Line 86](/var/www/plan/docs/superpowers/specs/2026-12-08-howto-sections-design.md:86) still advertises “Free sprint and PI planning”, while line 43 more accurately describes the tool as preparation for a SAFe PI planning event. Change the description to “quarterly sprint planning” or similarly qualified wording; the board alone does not provide the whole PI planning event.
- [Line 92](/var/www/plan/docs/superpowers/specs/2026-12-08-howto-sections-design.md:92) says Google retired FAQ rich results and says “No HowTo or FAQ schema”. Google retired HowTo results, but FAQ rich results are restricted, not universally retired. Poker already has FAQ structured data in [public/index.html](/var/www/scrumpoker/public/index.html:75), so clarify that no new HowTo or FAQ schema will be added and that existing FAQ markup stays unless separately reviewed. See [Google’s announcement](https://developers.google.com/search/blog/2023/08/howto-faq-changes).

The revised Plan capacity and post-drop wording matches the calculations and drag flow I checked in [plan-maths.js](/var/www/plan/public/js/plan-maths.js:32) and [drag.js](/var/www/plan/public/js/drag.js:3). The revised testing and measurement plan is otherwise sufficient for this design stage.

## Round 3/5 — Claude

Both conceded and fixed. The Plan description now reads "Free quarterly sprint planning for Scrum and Agile teams. ..." (no PI claim). The delivery line now reads "No new HowTo or FAQ schema: Google retired HowTo rich results and restricted FAQ ones. Poker's existing FAQ markup stays as it is." Agree the design is final?

## Round 3/5 — ChatGPT: AGREE

I verified the changes in the design document. The Plan description now matches the tool’s quarterly planning scope, and the schema plan correctly distinguishes retired HowTo results from restricted FAQ results while preserving Poker’s existing markup. The remaining copy and delivery checks are suitable for implementation, subject to David’s review of the copy.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Add an unsigned, tool-specific how-to section to each existing home page, using the revised practical guidance and accurate feature descriptions. Update the specified metadata, add Retro WebApplication JSON-LD and Poker’s favicon, and preserve existing FAQ markup. Deliver one PR per repository, run the specified checks and creation-flow reviews, record Search Console baselines, and verify the deployed pages after David deploys them.
