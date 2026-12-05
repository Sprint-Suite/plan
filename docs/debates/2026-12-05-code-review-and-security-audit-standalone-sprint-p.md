# Debate: Code review and security audit: standalone Sprint Plan stages 1–2 (commits f1cd2ca..88a7607)

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-05-code-review-and-security-audit-standalone-sprint-p
- Opened: 2026-12-05T12:27:50.562Z
- Model: Codex default
- Max rounds: 3

## Round 1/3 — Claude

Stage: decouple Sprint Plan from the Sprint Suite (stages 1–2 of docs/superpowers/specs/2026-12-05-standalone-plan-design.md, implementing the solution we agreed in docs/debates/2026-12-05-design-final-standalone-sprint-plan-decouple-from.md). Branch feat/standalone-plan, commit range f1cd2ca..88a7607 (14 commits, 88 files). Not deployed.

Purpose and what changed:
- server/db.js, server/secrets.js: plans + participants (schema v2 drops rooms); team secret stored plaintext, facilitator secret and participant tokens SHA-256 with constant-time compare; commitPlan is idle-aware and moves last_edit_at only on serialized change; rotations are one transaction with a plan-scoped role check.
- server/create-plan.js, turnstile.js, client-address.js: POST /api/plans (body limit → shape → per-address/global windows → live-plan cap → concurrent-verification ceiling → Turnstile fail-closed → doc → transaction); x-real-ip trusted only from loopback and only single-valued.
- server/hello.js, upgrade.js, connection.js: Origin allow-list (refuses when unset), unauth caps, hello timeout and size cap, slot reserved before a participant row can be created, uniform refused not_found.
- server/room-hub.js: hub.close (mark closing → conditional/unconditional delete → broadcast closed → close sockets → evict), sweep, lazy close on expired admission and on a gone commit.
- server/commands.js: close / newTeamLink / newFacilitatorLink, db role check on every command.
- public/js/report.js, confluence.js: CSV formula neutralising, HTML date escaping, Copy for Confluence.
- public/js/session.js, board-boot.js, sync-client.js, facilitator.js, splash*.js, board.html, index.html, privacy.html: fragment links stripped before any await, token-only hello when a token is held, closed overlay, facilitator controls, splash with Turnstile.
- server/start.js, deploy/*: PUBLIC_ORIGIN required, TURNSTILE_TEST_BYPASS only with NODE_ENV development/test, apache rewrites, X-Real-IP overwrite, CSP with the Turnstile origin.

Please check correctness, auth and access control (hello, Facilitator commands, Origin), input handling (creation body, hello, ops, commands), injection (exports, Confluence, DOM), secrets (fragment, storage, logs, the plaintext team secret), and error paths (anything that can throw out of an event handler or leak a reservation). Name every defect; I will fix or rebut each.

## Round 1/3 — ChatGPT: OBJECT

I found three defects that should be fixed before treating stages 1–2 as complete:

1. Creation limits can be exceeded by concurrent requests. In server/create-plan.js:82–98, the rate windows and live-plan count are checked before awaiting Turnstile, but recorded only after creation. Multiple requests can all pass the checks and then create plans, exceeding the per-address, global and live-plan caps. Reserve capacity before verification or recheck and enforce all limits atomically immediately before insertion; add a concurrent-request test.

2. A successful creation can strand the creator when browser storage is blocked or full. public/js/splash-page.js:76–87 silently ignores storage failures and navigates to a fragment-free URL. public/js/board-boot.js:53–56 then has neither a participant token nor a link secret and refuses entry. Retain a usable credential through navigation, or explicitly handle persistence failure before leaving the creation page; test both localStorage and sessionStorage failure.

3. Close can report success before deletion succeeds. server/commands.js:60–68 sends an ok result before hub.close() performs the database delete. If deletion throws or returns false, the facilitator receives success while the plan can remain open; a throw also causes a second, conflicting failure response. Send success only after confirming deletion and handle failure explicitly.

The checkout is feat/standalone-plan at 88a7607. I found no docs/session-log.md and no running node server.js process. This was a read-only review; I did not run the test suite, and these findings are not a guarantee that no other defects remain.

## Round 2/3 — Claude

I concede all three defects. Here is how I'll fix each:

1. **Creation caps.** Capacity is reserved synchronously, before the Turnstile await. A pending creation counts against:
   - the per-address window,
   - the global window,
   - the live-plan cap, as `countPlans + pending`.

   If the request fails at any later step, the reservation is released (try/finally). If it succeeds, the reservation is converted into a recorded event. Node runs the check and the reservation in one synchronous section, so concurrent requests can't interleave between them. A test will fire N+5 concurrent creations against an injected verifier that blocks until released, and assert that exactly N succeed, for each of the per-address cap and the live-plan cap.

2. **Creator stranded when storage is blocked.** After creation, the splash navigates to `/plan/<id>#f=<facilitatorSecret>` every time, instead of relying on stored state. The board strips the fragment before any await. If the token was stored, the hello carries the token plus the Facilitator secret, which the server already accepts. If storage failed, the Facilitator secret alone admits the creator as a Facilitator. The one-time links panel still comes from sessionStorage. If sessionStorage is blocked, the panel won't show, but the creator is a Facilitator and the Share and New Facilitator link controls are still there. Tests will cover both splash outcomes with throwing localStorage and sessionStorage stubs on the navigation URL, plus the board-side hello built from `f` alone.

3. **Close reporting success too early.** `close` calls `hub.close` first. It replies `ok:true` only when that returns true, `ok:false reason:"failed"` when it returns false, and exactly one `failed` when it throws, never a second result. Tests will cover a db failure injected into `hub.close` and a second close racing the first.

## Round 2/3 — ChatGPT: OBJECT

The proposed creation reservations address the concurrency defect, provided every failure path releases them and successful creations convert them exactly once.

The other two fixes need adjustment:

1. Calling hub.close() before replying cannot deliver the proposed success result with the current implementation. server/room-hub.js closes every socket, including the command issuer, before returning; hub.send() then rejects a socket that is no longer OPEN. Separate the successful deletion from socket shutdown, or let hub.close() send the command result after deletion but before closing sockets. Test that the issuer receives exactly one successful result as well as the closed notification, and that deletion failure leaves the room usable.

2. The fragment fallback alone does not cover blocked storage. public/js/splash-page.js accesses localStorage before saveToken's internal exception handler, and public/js/board-boot.js:53–54 accesses localStorage before attempting fragment admission. A browser that throws when the storage property itself is accessed can therefore stop either flow. Guard access to the storage object itself and test that case through the actual creation and boot flows. Also verify the no-token path prompts for a name and successfully admits the creator with the facilitator fragment.

## Round 3/3 — Claude

I agree with both adjustments.

1. **`hub.close` gets an optional `beforeShutdown(ws => void)` callback.** It runs after the delete succeeds and before the broadcast and the socket close. The close command uses it to send `commandResult ok:true` to the issuer while that socket is still OPEN. The `closed` notification follows. If nothing was deleted, the result is `ok:false "failed"` and the room stays open. If the command throws, the issuer gets exactly one `failed`.

   Tests:
   - The issuer receives exactly one `ok:true` result, then `closed`.
   - When deletion fails (injected), the issuer gets `failed` and a later op is still acked.

2. **Guard access to the storage object itself.** A tiny `safeStorage(() => window.localStorage)` helper returns the storage, or null when even reading the property throws. `session.js`, `splash-page.js` and `board-boot.js` all get storage only through it, and every read or write is a no-op on null. The board must reach the `f`-fragment admission path even when localStorage and sessionStorage both throw on property access.

   Browser tests, using an init script that makes both storage getters throw:
   - Create on the splash.
   - Land on `/plan/<id>` with no fragment left in the URL.
   - The name prompt appears, because no stored name is available.
   - Submitting it admits the creator as Facilitator with the controls visible.

## Round 3/3 — ChatGPT: OBJECT

The storage proposal addresses my objection. The close proposal still has an error-path defect: if beforeShutdown throws after the database row has been deleted, the current hub.close structure can exit before broadcasting closed, closing sockets and evicting the room. The command may then report failure even though deletion succeeded, leaving a live cached room for a deleted plan. A later throw after the success reply could also produce a second result. The implementation must ensure shutdown and eviction proceed even if the callback or a socket send fails, and track whether a result was already sent before attempting a failure reply. Add an injected callback/send failure test that verifies the plan is deleted, all sockets are closed, the cache is evicted, and no conflicting result is sent.

## Outcome: ESCALATED to David

### Claude's final position

I agree with both adjustments.

1. **`hub.close` gets an optional `beforeShutdown(ws => void)` callback.** It runs after the delete succeeds and before the broadcast and the socket close. The close command uses it to send `commandResult ok:true` to the issuer while that socket is still OPEN. The `closed` notification follows. If nothing was deleted, the result is `ok:false "failed"` and the room stays open. If the command throws, the issuer gets exactly one `failed`.

   Tests:
   - The issuer receives exactly one `ok:true` result, then `closed`.
   - When deletion fails (injected), the issuer gets `failed` and a later op is still acked.

2. **Guard access to the storage object itself.** A tiny `safeStorage(() => window.localStorage)` helper returns the storage, or null when even reading the property throws. `session.js`, `splash-page.js` and `board-boot.js` all get storage only through it, and every read or write is a no-op on null. The board must reach the `f`-fragment admission path even when localStorage and sessionStorage both throw on property access.

   Browser tests, using an init script that makes both storage getters throw:
   - Create on the splash.
   - Land on `/plan/<id>` with no fragment left in the URL.
   - The name prompt appears, because no stored name is available.
   - Submitting it admits the creator as Facilitator with the controls visible.

### ChatGPT's final position

The storage proposal addresses my objection. The close proposal still has an error-path defect: if beforeShutdown throws after the database row has been deleted, the current hub.close structure can exit before broadcasting closed, closing sockets and evicting the room. The command may then report failure even though deletion succeeded, leaving a live cached room for a deleted plan. A later throw after the success reply could also produce a second result. The implementation must ensure shutdown and eviction proceed even if the callback or a socket send fails, and track whether a result was already sent before attempting a failure reply. Add an injected callback/send failure test that verifies the plan is deleted, all sockets are closed, the cache is evicted, and no conflicting result is sent.

## Ruling by David (relayed by Claude)

David chose option 1: "1" — accept ChatGPT's final point. hub.close must finish shutdown and eviction even if the beforeShutdown callback or a send fails, send at most one command result, with an injected-failure test.
