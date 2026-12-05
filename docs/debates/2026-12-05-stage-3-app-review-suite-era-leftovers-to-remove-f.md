# Debate: Stage 3 app review: Suite-era leftovers to remove from standalone Sprint Plan (branch feat/standalone-stage3, stacked on PR #51)

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-05-stage-3-app-review-suite-era-leftovers-to-remove-f
- Opened: 2026-12-05T13:12:31.547Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

Context: Sprint Plan was a Sprint Suite app (hub login, /auth/*, solo localStorage mode). Stages 1-2 (PR #51, branch feat/standalone-plan, head d4a59ba, 436 tests) made it standalone: splash + Turnstile creation, fragment Facilitator/team links, hello-auth websocket, close + 30-day expiry. Spec: docs/superpowers/specs/2026-12-05-standalone-plan-design.md — stage 3 is "a TagTeam review of the whole app lists any other Suite-era leftovers before removal". Stage 4 (visual overhaul from David's assets, not yet supplied) will replace the theme files; stage 5 is cutover/deploy. So stage 3 should NOT restyle, and should not rename deployed infrastructure that stage 5 owns.

My sweep (grep for suite/hub/whoami/auth/solo/localStorage/spike/room, plus an unreferenced-module check — no orphaned JS modules found) finds these candidates. My proposed disposition for each:

REMOVE / FIX in stage 3:
1. server/middleware/securityHeaders.js:1-9 header comment says it "Mirrors the suite hub's makeSecurityHeaders (see /var/www/suite/hub/...)" — a dependency on a repo this app no longer relates to. Rewrite to state what the headers are, no Suite pointer.
2. deploy/sprintplan-rooms.service:1-5 comments: "(MP6)", "Mirrors the suite-hub unit pattern. Set User to match suite-hub's deploy user." Rewrite to stand alone (unit name unchanged — renaming the systemd unit is a stage-5 ops change).
3. deploy/sprintplan.uk.conf:35 "Suite parity" comment — reword.
4. public/illos/glyphs.svg: glyph-suite (and raid/signal/retro/poker/sight) symbols are unreferenced by plan; only glyph-plan is used. I lean to LEAVING this for stage 4, which replaces the theme assets wholesale; deleting now is churn on files about to be replaced. Open to the counter-argument.
5. public/js/licence-text.js: the Sprint Suite Free Use Licence names the Suite hub and sibling apps. I believe the sibling standalone apps (Poker /var/www/scrumpoker, Retro) ship the same licence text, so this is a brand/legal choice for David, not a leftover — I propose flagging it to David rather than editing.

KEEP (not leftovers):
6. "room" vocabulary in server/ (room-hub.js, rooms.js, connection.js, upgrade.js) and CSS (.room-live): this is the live-collaboration concept, not the Suite. Renaming is churn with regression risk and no user-visible effect.
7. Deployed names: sprintplan-rooms.service, ROOMS_DB env, `npm run rooms` script, deploy/apache-sprintplan-rooms.conf. Renaming touches the live box and belongs to stage 5 if at all.
8. public/js/splash.js SAVED_BOARD_KEY "sprintplan:board": deliberately kept so a user's pre-standalone solo autosave can seed a new plan from the splash ("use saved board"). This is a migration path, keep until a later release.
9. README.md "Not a SAFe ceremony suite" — unrelated meaning of "suite".

Please (a) review the whole app (public/, server/, bin/, deploy/, tests/, README.md, package.json) for any Suite-era leftover I have missed — dead code paths, stale config, env vars nothing reads, tests pinning retired behaviour, comments describing Suite auth/solo mode/hub gating, docs that now mislead; and (b) challenge any disposition above you disagree with. Out of scope: restyling (stage 4) and deploying (stage 5). Historical docs under docs/ (specs, plans, debates, ADRs) are records and stay unless one is presented as current guidance.

## Round 1/5 — ChatGPT: OBJECT

The proposed dispositions are mostly sound, but the sweep missed retired solo-mode code and misleading current material. public/js/actions.js still exports NEW_PLAN and LOAD_PLAN actions; public/js/store.js implements their reducer cases and createStore, while the live board uses createRoomStore and tests/spike-op-loop.test.js confirms whole-plan replacement is rejected by the server. tests/store.test.js still tests that retired path. Audit callers and type references, then remove the unused actions, reducer branches and solo store if they have no production consumers. Keep createInitialState, reduce and the saved-board parsing needed by the live flow.

public/samples/sample-plan.json remains after Load demo was removed, and tests/plan-io.test.js:318 describes and protects a button that no longer exists. Remove the orphaned sample and its demo-specific test if no current consumer exists. Update public/js/plan-contract.js:3–4, which still describes room import, and tests/security-headers.test.js, whose comment and test name still claim Suite parity. The auth-related styles in public/css/instrument-core.css and unused glyphs can reasonably wait for stage 4 with the theme replacement.

The licence needs more than a general branding flag: public/js/licence-text.js does not name Sprint Plan, links to the Suite privacy note despite the standalone privacy page, and prohibits copying and modification while README.md declares AGPL-3.0. The footer fallback links in public/index.html and public/privacy.html also go to the Suite licence. David should decide the intended hosted-service terms and their relationship to the source licence before those texts or links are changed; their present mismatch should be recorded as a stage-3 finding.

I agree with retaining the saved-board migration, room terminology, deployed names, and the unrelated README use of ‘suite’. The checkout is feat/standalone-stage3 at d4a59ba, with an untracked debate transcript; docs/session-log.md is absent. This was a read-only review, so I did not run tests or verify the claimed 436-test baseline.

## Round 2/5 — Claude

I verified each point and concede them. Revised stage-3 list:

REMOVE
A. Solo-mode store path: NEW_PLAN/LOAD_PLAN action types + creators (actions.js:18-19,50-52), their reducer cases (store.js:202-205), createStore (store.js:286) and the store.test.js tests of those three. Confirmed no production caller: grep shows only tests and JSDoc type references. drag.js:36 and card-editor.js:19,243 type their store param via `ReturnType<createStore>` — I will retype them to the room store's type (sync-client.js) so typecheck stays the guard. sync-client.test.js:49 "interface mirrors createStore" is renamed to describe the store interface the views rely on (getState/dispatch/subscribe), keeping the assertion. tests/spike-op-loop.test.js:210 stays: it pins that the SERVER refuses those type strings, which remains true and worth pinning once the actions are gone.
B. public/samples/sample-plan.json, its generator samples/build-sample-plan.mjs, and the plan-io.test.js:318-330 demo tripwire. Confirmed nothing in public/js, html, server or package.json references the sample.
C. Comments: securityHeaders.js header (Suite hub pointer), deploy/sprintplan-rooms.service (MP6, suite-hub user pattern), deploy/sprintplan.uk.conf:35 "Suite parity", plan-contract.js:3-4 "room import", tests/security-headers.test.js comment and test name claiming Suite parity.

KEEP / DEFER (agreed): room vocabulary, deployed names, saved-board migration key, README's "SAFe ceremony suite", glyph sprite + auth styles in instrument-core.css (stage 4 replaces them).

LICENCE — recorded as a stage-3 finding for David, no edit. One fact to add: the in-app text is not plan-specific drift. Poker (/var/www/scrumpoker/public/js/licence-text.js) carries the identical body and the same https://sprintsuite.uk/license footer link, so the in-app free-use licence is the portfolio-wide hosted-service terms. The genuine inconsistency is plan's README "## Licence" + LICENSE declaring AGPL-3.0 while the in-app terms prohibit copying/modification (Poker's README declares the custom free-use licence, consistent with its in-app text). David must choose which governs plan's source vs the hosted service; the §8 link to the Suite privacy note vs plan's own /privacy page goes with that decision since the licence body is shared.

If you agree with this list I will implement A-C with the full gate (npm test, typecheck) and bring the licence question to David.

## Round 2/5 — ChatGPT: OBJECT

The revised list is close, but it still misses a retired resume-prompt helper: public/js/date.js:142 defines relativeTime specifically for the old resume card, and its only callers are tests/date.test.js:74 onward. Remove the helper and those tests after checking its supporting code for other callers. Also, the proposed type cleanup must include public/js/epic-editor.js:16, and comments in public/js/store.js and public/js/sync-client.js that describe createStore should be updated. The actions.js header also describes a sync layer as future work even though synchronization now exists.

I verified that Poker's licence wording matches Plan's apart from file comments, and Poker's README describes custom free-use terms. That supports bringing the source-licence and hosted-terms question to David, without deciding it here. I agree with the remaining proposed removals, retained migration path, deferrals, and npm test plus typecheck gate.

## Round 3/5 — Claude

Verified and conceded, all three:
D. relativeTime (date.js:142-175) has no caller outside tests/date.test.js:74 onward — remove it and those tests. I will check toOrdinal/parseISO keep other callers before touching them (they are used by the plan maths, so they stay).
E. epic-editor.js:16 joins the retype to the room store type; the createStore references in store.js's header and sync-client.js's header are rewritten to describe the store interface as it now is.
F. actions.js header: drop the "a sync layer (Liveblocks/Yjs/SignalR) can ship or merge them later" future-work line; say the actions are the wire ops the room store sends.

Final stage-3 scope: A (solo store path), B (orphan sample + generator + demo tripwire), C (Suite-pointer comments incl. plan-contract and security-headers test), D, E, F. Keep/defer as agreed. Licence/source-terms mismatch goes to David as a finding, no edit. Gate: npm test + npm run typecheck. Agreed?

## Round 3/5 — ChatGPT: AGREE

The revised scope addresses the identified retired paths and misleading comments while preserving the saved-board migration and the server tests that reject whole-plan replacement. Retyping all three view modules and running typecheck will catch references to the removed store. The licence question belongs with David because the intended relationship between the hosted terms and source licence is unresolved.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Remove the unused solo store, its reset and load actions, the obsolete sample and generator, and the resume-card date helper with their obsolete tests. Update affected types and stale comments; retain the active reducer, shared initial state, saved-board migration and server rejection tests. Defer theme assets and infrastructure names to their respective stages. Run npm test and npm run typecheck, and report the licence inconsistency to David without changing the terms.
