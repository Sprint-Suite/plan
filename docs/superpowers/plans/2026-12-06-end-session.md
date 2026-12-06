# End session (plan#57) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Facilitator-only "End session" command removes every non-Facilitator participant (rows deleted, sockets cut, team link rotated) without closing the plan.

**Architecture:** One SQLite transaction in `server/db.js` deletes the rows and rotates the team secret, returning the removed ids. The `endSession` socket command in `server/commands.js` cuts those sockets first, then notifies the survivors. The browser gains an `ended` frame, a compare-and-clear token helper, a reworded not-found message for a refused stored token, and a Facilitator menu item.

**Tech Stack:** Node ESM + `ws` + better-sqlite3 (server); vanilla JS modules with JSDoc `@ts-check` (browser); `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-06-end-session-design.md` (agreed in debate `docs/debates/2026-12-06-design-final-end-session-plan-57-facilitator-remov.md`).

## Global Constraints

- Gates: `npm test` and `npm run typecheck`, both green before every commit.
- Thresholds for new code: functions ≤ 30 lines, cyclomatic ≤ 10, ≤ 4 parameters, files ≤ 400 lines.
- Never log a command result or a hello; they carry links and secrets.
- Every credential failure stays `not_found`; no new refusal reason.
- Command name: `endSession`. Server frame to a removed socket: `{ "type": "ended" }`, then close code 1000.
- Copy (exact):
  - menu item: `End session`
  - confirm heading: `End session`
  - confirm message: `Everyone except Facilitators leaves the plan now. The board stays as it is. You'll get a new share link to send when you start again. Anyone with the Facilitator link can still get in: use New Facilitator link first if it has gone further than it should.`
  - confirm button: `End session`
  - link dialog heading after success: `Session ended`
  - overlay text for a removed, connected person: `The Facilitator has ended this session. Ask them for the new link to rejoin.`
  - not-found text when a stored token was refused: `This plan has been closed, or the Facilitator ended your session. Ask them for a new link.`

## Review Focus

1. A removed participant's socket that ignores or survives `close()` must still be unable to apply ops or commands (pinned in Task 2, "close is a no-op").
2. One removed socket whose send throws must not stop the others being cut (Task 2, injected send failure).
3. The current Facilitator link still admits after End session; a stale one does not (Task 2).
4. Two tabs: a refusal or an `ended` arriving after another tab saved a newer token must leave the newer token in place (Tasks 3 and 4).
5. A refused stored token with no link shows the reworded message; a browser with no token keeps the old one (Task 3).

---

### Task 1: `endSession` in the store

**Files:**
- Modify: `server/db.js` (after `rotateTeamSecret`)
- Test: `tests/plans-db.test.js`

**Interfaces:**
- Produces: `endSession(db, { planId: string, participantId: string, teamSecret: string }): string[] | null`. Returns null when the issuer is not a current Facilitator of the plan; otherwise the ids of the deleted participants (possibly empty).

- [ ] **Step 1: Write the failing tests** in `tests/plans-db.test.js`, following the file's existing seeding style:
  - `endSession deletes every non-Facilitator row, keeps every current Facilitator, and rotates the team secret`. Seed a plan with Facilitators F1 and F2 (current generation), member M, and D (demoted: a Facilitator before a `rotateFacilitator` by F1). Assert the result is the set {M.id, D.id}, F1 and F2 still pass `isFacilitator`, `findParticipant` for M's and D's token hashes is null, and `loadPlanMeta(db, planId).teamSecret` equals the new secret.
  - `endSession by a non-Facilitator returns null and changes nothing`. The participant count and the team secret are unchanged.
  - `endSession only touches its own plan`. A member of a second plan survives.
  - `endSession leaves the plan document and last_edit_at untouched`.

- [ ] **Step 2: Run** `node --test tests/plans-db.test.js`. Expected: FAIL (`endSession` is not exported).

- [ ] **Step 3: Implement `endSession`** as a `db.transaction`. Check `isFacilitator`, `SELECT id` for the rows where `facilitator_gen IS NULL OR facilitator_gen <> (plan's current gen)`, delete those rows, update `team_secret`, and return the ids.

- [ ] **Step 4: Run** `node --test tests/plans-db.test.js`. Expected: PASS.

- [ ] **Step 5: Commit** `feat(server): endSession store transaction (plan#57)`.

### Task 2: The `endSession` command and the removed-socket guard

**Files:**
- Modify: `server/commands.js`, `server/connection.js` (top of `handleMessage`)
- Create: `tests/end-session.test.js` (`facilitator-commands.test.js` is at 191 lines; keep the new suite separate, reusing its `boot` / `joined` / `facHello` / `cmd` pattern and `tests/helpers/plan-harness.js`)

**Interfaces:**
- Consumes: `endSession` from Task 1.
- Produces: the client sends `{ type: "command", reqId, name: "endSession" }` and receives `commandResult` `{ ok: true, link: "/plan/<id>#t=<secret>" }` or `{ ok: false, reason: "forbidden" | "failed" }`. Removed sockets receive `{ type: "ended" }` then close 1000. Surviving sockets receive `{ type: "teamLink", link }`. `ws.meta.removed = true` marks a cut socket.

- [ ] **Step 1: Write the failing tests** in `tests/end-session.test.js`:
  - `a member's endSession is forbidden and nobody is removed`
  - `endSession cuts every member socket, keeps every Facilitator socket, and sends survivors the new link`. F1 and F2 are Facilitators; M has two sockets sharing one token (join, then join again with `participantToken: welcome.participantToken`); N is a second member. F1 issues. Assert: F1 gets `ok: true` with a link matching `^/plan/<id>#t=[A-Za-z0-9_-]{43}$`; both of M's sockets and N's socket receive `ended` then close with 1000; F1 and F2 each receive `teamLink` equal to the result link; `server.socketCount(planId)` is 2.
  - `after endSession a removed token, and the old team link, are both refused not_found`
  - `after endSession the current Facilitator link admits and a stale one does not`. Run newFacilitatorLink first, then endSession. The new Facilitator link joins; the original `plan.facilitatorSecret` is refused `not_found`.
  - `a removed socket whose close is a no-op still cannot apply an op`. Patch `WebSocket.prototype.close` to a no-op for the server-side sockets, restored in cleanup. End the session, have M send a `SET_PLAN_TITLE` op, wait 100 ms. Assert F1 received no `op` frame with that opId and the stored title is unchanged.
  - `a removed socket whose ended send throws is terminated, and the other removed sockets are still cut`. Patch `WebSocket.prototype.send` to throw only on the first `{"type":"ended"` string. Both M and N close, and F1 still gets `ok: true`.
  - `a failed transaction reports failed and removes nobody`. Make `db.prepare` throw for the participant DELETE, as `breakDelete` does in `facilitator-commands.test.js`. Assert `{ ok: false, reason: "failed" }`, M still open, and M's token still admits.

- [ ] **Step 2: Run** `node --test tests/end-session.test.js`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - `commands.js`: add `"endSession"` to `NAMES`. Add `endSession(ctx, ws, planId)`. It calls the store with a `newSecret()`; null → `{ ok: false, reason: "forbidden" }`. It then calls `cutRemoved(hub, planId, removedIds)`, then sends `teamLink` to every remaining member, each send in its own try/catch, and returns `{ ok: true, link }`. A throw from the store → `failed`. Once committed, a throw from notification must not turn into `failed`.
  - `cutRemoved` sets `s.meta.removed = true` on each matching socket before anything that can throw, then in a per-socket try/catch sends `ended` and calls `close(1000)`, with `terminate()` in the catch.
  - Route `endSession` in `handleCommand` alongside the two rotation commands. Keep `handleCommand` under the thresholds; a small name → function map is fine.
  - `connection.js` `handleMessage`: return at once if `ws.meta.removed` or `ws.readyState !== WebSocket.OPEN`.

- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: all pass.

- [ ] **Step 5: Commit** `feat(server): endSession command cuts removed sockets first (plan#57)`.

### Task 3: Compare-and-clear tokens and the offline message

**Files:**
- Modify: `public/js/session.js`, `public/js/admission.js`, `public/js/board-boot.js`
- Test: `tests/session.test.js`, `tests/admission.test.js`

**Interfaces:**
- Produces:
  - `clearTokenIf(store: KeyStore | null, planId: string, token: string): void` removes the stored token only if it currently equals `token`.
  - `admitToPlan` keeps its signature, and its `Outcome` gains `hadToken?: boolean` (true when a token was stored at the start) and `token?: string` (the token this tab is admitted with: the one sent in the hello, or `welcome.participantToken` for a new member).
  - `bootPlan` returns `{ store, isFacilitator, teamLink, token }`, where `token` is the admitted token.

- [ ] **Step 1: Write the failing tests:**
  - `session.test.js`: `clearTokenIf removes a matching token and keeps a different one`, plus a null-store no-op.
  - `admission.test.js`: `a refused token is cleared only if it is still the stored one`. The fake `connect` sets a different stored token before resolving `not_found`; that newer token survives.
  - `admission.test.js`: `hadToken is true when a stored token was refused and no link was present`, and false when there was no token.
  - `admission.test.js`: `token is the stored token on a token join and welcome.participantToken on a fresh join`.

- [ ] **Step 2: Run** `node --test tests/session.test.js tests/admission.test.js`. Expected: FAIL.

- [ ] **Step 3: Implement.** In `admission.js`, replace `clearToken(local, planId)` with `clearTokenIf(local, planId, token)` and add `hadToken` / `token` to the outcome. In `board-boot.js`, when the outcome is `not_found` and `hadToken` is true, call `showNotFound` with the exact reworded copy from Global Constraints; otherwise keep the existing behaviour. Return `token` from `bootPlan`.

- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: all pass.

- [ ] **Step 5: Commit** `feat(client): compare-and-clear tokens; ended-session not-found copy (plan#57)`.

### Task 4: `ended` frame and the Facilitator menu item

**Files:**
- Modify: `public/js/sync-client.js`, `public/js/facilitator.js`, `public/js/main.js`, `public/board.html`
- Test: `tests/sync-client.test.js`

**Interfaces:**
- Consumes: `clearTokenIf` and `bootPlan().token` from Task 3; the `endSession` command and the `ended` frame from Task 2.
- Produces: the `Callbacks.onEnded: () => void` default no-op; `showClosed(message?: string)` sets `#closed-text` when a message is given.

- [ ] **Step 1: Write the failing tests** in `tests/sync-client.test.js`:
  - `an 'ended' frame ends the session, fails pending commands, calls onEnded not onClosed, and the following transport close does not call onDisconnect`.

- [ ] **Step 2: Run** `node --test tests/sync-client.test.js`. Expected: FAIL.

- [ ] **Step 3: Implement.**
  - `sync-client.js`: an `ended` handler calls `end()` then `cb.onEnded()`. Add `onEnded` to the callbacks typedef and defaults.
  - `facilitator.js`: `showClosed(message)`. Add an `endSession` entry to `menuActions`: `confirmModal` with the exact copy, then `rotateAndShow(deps, "endSession", { heading: "Session ended" })`.
  - `board.html`: `<button type="button" class="btn btn-ghost btn-sm" data-fac="endSession" role="menuitem">End session</button>` between the New Facilitator link and Close plan buttons.
  - `main.js`: `onEnded` → `clearTokenIf(localStorage-safe store, planId, session.token)`, then `showClosed(<overlay copy>)`. `session` is not assigned yet when the handlers are built, so read it through a ref, as `facilitatorRef` is.

- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: all pass.

- [ ] **Step 5: Browser check.** Start the app locally, using the Playwright recipe in memory `dev-env-verification`. Open a Facilitator tab and a member tab. End the session from the Facilitator tab and confirm the member tab shows the overlay copy and the Facilitator sees the *Session ended* link dialog. Reload the member tab with no link and confirm the reworded not-found text appears. Take a screenshot of each.

- [ ] **Step 6: Commit** `feat(client): End session menu item and ended overlay (plan#57)`.
