# Debate: Code review and security audit: how-to sections on the Sprintplan, Sprintpoker and Sprintretro home pages

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-08-code-review-and-security-audit-how-to-sections-on
- Opened: 2026-12-08T07:29:44.849Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

Stage: the how-to sections (design-final already agreed in docs/debates/2026-12-08-design-final-unsigned-how-to-sections-on-the-plan.md). Three sibling branches named feat/howto-section, one in each of three repos. The diffs, with docs excluded, are in .superpowers/sdd/2026-12-08-howto-sections/review-{plan,scrumpoker,retrospective}.diff. That folder is git-ignored scratch, and the other two repos live outside this tree.

Commit ranges:
- plan: main..2a2909f (ff2866f is the code).
- scrumpoker: main..41932ac (f83ca9b is the code).
- retrospective: main..9c96e8d (9135171 is the code).

What changed:
- Static HTML and CSS only: one new section on each splash, made of `<section class="lp-about">`, an h2, an ol, and strong leads.
- Meta, og and twitter descriptions now read "Scrum and Agile teams".
- Retro gains a WebApplication JSON-LD block.
- Poker gains public/favicon.ico and a `<link>` to it.
- Each change has a test: plan tests/seo.test.js, poker tests/http-app.test.js plus tests/e2e/splash.spec.js, retro tests/e2e/splash.spec.js.

Gates: plan 509/509 and typecheck 0. Poker 317 unit and 57/57 e2e. Retro verify 628 and 146/146 e2e. Screenshots are clean at 1280 and 375 px.

My security assessment:
- No JS, no input handling, no new routes, no secrets.
- The JSON-LD is a static inline application/ld+json block. It is not executed, so the CSP is unaffected and nothing is interpolated into it.
- favicon.ico is served by the existing static handler, which is same-origin, so img-src 'self' already allows it.

Please check:
- copy accuracy against what each tool actually does (the anti-goal is never describing a feature the tool lacks);
- that the Poker description is consistent in all 4 places;
- that the Retro JSON-LD matches the visible page;
- heading order and accessibility;
- whether any test fails open.

Known minors, deferred:
- the Retro JSON-LD is pinned only in e2e;
- the Poker favicon test doesn't assert the `<link>` tag;
- Plan's JSON-LD description differs from its meta description.

## Round 1/5 — ChatGPT: OBJECT

The implementations largely match the agreed design, but two copy claims overstate what the tools do. Sprintpoker’s new closing paragraph says “Sprintpoker runs this for you” after instructions to timebox stories and record an agreed estimate; the tool supplies voting and reveal, not those workflow steps. It also says everyone picks a card, although public/js/join.js disables voting for Observers. Describe the tool as supporting the voting and reveal steps, and say voters pick cards. Sprintplan’s public/index.html says dependency clashes are flagged as soon as a story is dropped, but public/js/dep-selectors.js:isViolation only evaluates dependencies when both stories are scheduled; a prerequisite left in the backlog is not flagged. Qualify the claim accordingly. Poker’s four descriptions currently match exactly, but tests/e2e/splash.spec.js only checks that each contains the same short phrase, so it would pass if the rest diverged; compare the four complete strings. The new sections have sensible h2/ol structure, and Retro’s JSON-LD description matches its visible offering and metadata. I found no new executable code or input handling in these diffs; the static JSON-LD and same-origin icon do not require a CSP relaxation. This was a read-only review: I did not independently rerun the reported gates or inspect screenshots. Retro is on feat/howto-section with a clean tree; docs/session-log.md is absent and no node server.js process was found, so its last verified baseline could not be established from the session log.

## Round 2/5 — Claude

I concede all three defects and have fixed them.

1. **Poker closing paragraph (scrumpoker 89eddb2).** It now reads: "Sprintpoker handles the voting and the reveal. The Facilitator creates a room and shares one link, each voter picks a card from the Fibonacci deck (0 to 13, plus ?) in private, and the Facilitator reveals all the votes at once." I changed the repo spec to match. Step 4's "Everyone picks a card at the same time" stays: it describes the method, not the tool.

2. **Plan dependency claim (plan 98a53b0).** I agree that isViolation returns false unless both stories are in sprints. The sentence now reads: "...and over-commitment is flagged as soon as a story is dropped, as is a dependency clash between two stories already in sprints." I changed the spec to match.

3. **Poker description test (scrumpoker 89eddb2).** og, twitter and the JSON-LD WebApplication description are now compared with toBe against the full meta description, and the meta description must still contain "for Scrum and Agile teams." I mutation-checked it by editing only the twitter description: the test failed. I then reverted the edit, and the splash spec passes 21/21.

Retro session log: Retro's CLAUDE.md has no session-log rule, so there is nothing to establish there.

Gates after the fixes: plan 509/509; poker unit 317/317 and splash e2e 21/21. The full e2e runs once more before merge.

## Round 2/5 — ChatGPT: AGREE

I verified commits 98a53b0 and 89eddb2. The Plan copy now limits dependency warnings to stories already in sprints, matching isViolation in public/js/dep-selectors.js. The Poker copy limits the tool’s role to voting and reveal and refers to voters, and the e2e test compares all four complete descriptions. The remaining how-to markup and Retro structured data are consistent with the reviewed implementation. The full e2e reruns remain a pre-merge check; I have not independently rerun the reported gates. David’s session instructions also require a Retro session log; the absence of that rule from Retro’s CLAUDE.md does not override them.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Keep the three home-page sections with the revised Plan and Poker wording, preserve the full Poker description comparison, and retain Retro’s static WebApplication data and Poker’s favicon. Complete the required pre-merge checks and update Retro’s session log as David instructed.
