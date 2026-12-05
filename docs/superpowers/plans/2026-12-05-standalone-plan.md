# Standalone Sprint Plan (stages 1 and 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sprint Plan runs standalone, with no Suite login. A Facilitator creates a plan from a Turnstile-checked splash page and shares a team link. The team co-edits over days, and the plan ends when the Facilitator closes it or after 30 idle days.

**Architecture:** Keep the rooms service: `server/room-hub.js`, the `applyOp` op loop, the limits and the keepalive. Replace the Suite auth layer with Retro's model:
- hashed Facilitator secret and per-participant tokens;
- a reversibly stored team secret;
- secrets carried in the URL fragment;
- authentication by the first websocket message (a hello).

Closing and expiry run through a new `hub.close`. The client drops local and solo mode entirely: `/` is the splash page and `/plan/<id>` is the board.

**Tech Stack:** Node 20 ESM, express 4.22.3, ws, better-sqlite3, vanilla ES modules, `node --test`, Playwright (CommonJS, headless) for in-browser checks.

**Spec:** `docs/superpowers/specs/2026-12-05-standalone-plan-design.md`. Agreed with ChatGPT in `docs/debates/2026-12-05-design-final-standalone-sprint-plan-decouple-from.md`. Read both.

**Out of this plan:** stage 3 (TagTeam app review), stage 4 (visual overhaul, which waits on David's assets) and stage 5 (cutover and deploy). Each gets its own plan. Stages 1 and 2 are **not deployed** until this whole plan is done and stage-reviewed.

## Global Constraints

- Every plan is a server plan. There is no localStorage board, resume prompt, Load demo, Clear plan, Import board, Collaborate live, Sprint Suite button, Log out, suite heartbeat or `/auth/*`.
- Secrets are 32 random bytes, base64url, 43 chars (`/^[A-Za-z0-9_-]{43}$/`). Plan ids are 16 random bytes, base64url, 22 chars (`/^[A-Za-z0-9_-]{22}$/`).
- Team secret: stored plaintext (`plans.team_secret`). Facilitator secret and participant tokens: stored as SHA-256 hex only, compared in constant time.
- Secrets never appear in a URL query string or a server log line. Links are `https://<origin>/plan/<id>#t=<team>` and `…#f=<facilitator>`.
- Idle expiry is 30 days: `PLAN_IDLE_MS = 30 * 24 * 3600 * 1000`. An edit is a commit whose serialized doc differs from the stored `plan_json`.
- Only Facilitators can close, share the team link, issue a new share link and issue a new Facilitator link. **The server checks the role from the database on every privileged command.**
- Closed, expired, unknown plans and bad secrets all produce the same refusal: `{ type: "refused", reason: "not_found" }`. The UI copy is "This plan doesn't exist or has been closed."
- Facilitator and participant secrets (and so the role) belong to a participant, not a socket.
- Closing always goes through `hub.close`. Never delete a plan row directly from a route or command handler.
- Hold all new code to `/var/www/CodingStandards/core/THRESHOLDS.md` (30-line functions, cyclomatic 10, 4 params, 400-line files). Comments say only what the next editor needs: no ticket keys, no history.
- Gate: `npm test` and `npm run typecheck`, both green, at the end of every task. **One exception:** after Task 1, the socket suites that Task 3 migrates may be red. Task 1 records the list, and Task 3 must end with it empty.
- The shared standard is not wired in this repo (there is no `lint:standards`). Hold new code to it by hand. Wiring it is a separate offer, not part of this plan.

## Review Focus

1. **Facilitator link opened in a second browser while the first is live.** Both are Facilitators (the same participant if the token is shared, otherwise two). A New Facilitator link from one demotes the other live, and the other's controls disappear without a reload. Test owned by Task 5.
2. **Refresh, or come back the next day.** The stored participant token rejoins as the same participant. No new participant row is created and there is no name prompt. Test owned by Task 3.
3. **A link whose fragment was dropped or mangled by a chat tool.** The page shows the not-found message and offers the splash page. It does not crash, and it does not show a raw error. Test owned by Task 7.
4. **The plan closes while someone has the card editor open.** The closed overlay sits above every modal, and further dispatches are not sent. Test owned by Task 8.
5. **Plan name or user name containing HTML, quotes or emoji.** These must show literally in the title, presence strip, all exports and Copy for Confluence. Tests owned by Tasks 2 and 6.

---

## File structure

| File | Status | Responsibility |
|---|---|---|
| `server/secrets.js` | new | `newSecret`, `newPlanId`, `hashSecret`, `matchesHash` |
| `server/db.js` | rewrite | schema v2 (`plans`, `participants`; drops `rooms`), plan and participant data access |
| `server/rooms.js` | modify | `applyOp` uses `commitPlan`, and a gone plan returns `{ ok:false, closed:true }` |
| `server/turnstile.js` | new | ESM port of Retro's `lib/turnstile.js` |
| `server/client-address.js` | new | trusted client IP |
| `server/create-plan.js` | new | `POST /api/plans`, `GET /api/config` |
| `server/hello.js` | new | hello validation, credential check, participant establishment |
| `server/commands.js` | new | Facilitator commands |
| `server/room-hub.js` | modify | `close`, `closing` state, member lookup by participant |
| `server/server.js` | rewrite (upgrade path) | Origin check, unauthenticated pool, hello admission, message routing; `startServer` |
| `server/limits.js` | modify | new limits |
| `server/start.js` | modify | env config; refuses to start without Turnstile and origin config |
| `server/auth.js`, `server/auth-seam.js`, `bin/install-auth-client.sh` | delete | |
| `public/index.html` | rewrite | splash page |
| `public/board.html` | new (from old `index.html`) | the board |
| `public/privacy.html` | new | privacy page |
| `public/js/session.js` | new | fragment read and strip, per-plan token, name |
| `public/js/sync-client.js` | modify | hello, welcome, refused, closed, role, teamLink |
| `public/js/main.js` | modify | room-only boot; local mode removed |
| `public/js/facilitator.js` | new | Facilitator menu, links panel, close dialog |
| `public/js/confluence.js` | new | `toConfluenceHtml(model)` |
| `public/js/report.js` | modify | CSV formula neutralising, HTML date escaping |
| `public/js/splash.js`, `public/js/turnstile-widget.js`, `public/js/licence-modal.js`, `public/js/licence-text.js`, `public/js/privacy-modal.js` | new | splash page and footer pop-ups |
| `public/js/auth-gate.js`, `suite-urls.js`, `logout.js`, `collaborate.js`, `resume-prompt.js` | delete | |
| `tests/helpers/plan-harness.js` | new | test server, seeding, hello joins |
| `deploy/*`, `bin/audit-rooms.mjs` → `bin/audit-plans.mjs`, `README.md` | modify | |

---

### Task 1: Plan storage and secrets

**Files:**
- Create: `server/secrets.js`, `tests/plans-db.test.js`
- Rewrite: `server/db.js` (keep the `meta.schema_version` idiom)
- Modify: `server/rooms.js` (`applyOp` commit call and result)
- Modify: `tests/spike-op-loop.test.js`, `tests/apply-op-rejects.test.js`, `tests/room-migration.test.js`, `tests/audit-rooms.test.js`, `bin/audit-rooms.mjs` → `bin/audit-plans.mjs` (these go to the new storage API; they are op-loop and storage tests and don't need sockets)

**Interfaces:**
- Produces (`server/secrets.js`):
  - `newSecret(): string`: 43-char base64url.
  - `newPlanId(): string`: 22-char base64url.
  - `hashSecret(s: string): string`: sha256 hex.
  - `matchesHash(s: unknown, hash: string): boolean`: constant time; false for a non-string.
- Produces (`server/db.js`):
  - `openDb(path): Database`: WAL and `foreign_keys = ON`. Schema v2: `DROP TABLE IF EXISTS rooms`, and create:
    - `plans(id TEXT PRIMARY KEY, team_secret TEXT NOT NULL, facilitator_hash TEXT NOT NULL, facilitator_gen INTEGER NOT NULL DEFAULT 1, plan_json TEXT NOT NULL, version INTEGER NOT NULL, created_at INTEGER NOT NULL, last_edit_at INTEGER NOT NULL)`
    - `participants(id TEXT PRIMARY KEY, plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, facilitator_gen INTEGER, joined_at INTEGER NOT NULL)`, plus an index on `plan_id`.
  - `createPlan(db, { id, teamSecret, facilitatorHash, doc, now }): void`: version 0, `created_at = last_edit_at = now`.
  - `loadPlanMeta(db, id): { id, teamSecret, facilitatorHash, facilitatorGen, lastEditAt } | null`: does not parse the doc.
  - `loadPlan(db, id): { id, doc, version, lastEditAt } | null`: migrates the doc the way `loadRoom` did, and throws on an unmigratable doc.
  - `commitPlan(db, id, doc, version, { now, cutoff }): "ok" | "gone"`: one transaction. If the row is missing, or `last_edit_at <= cutoff`, return `"gone"` (no write). Otherwise write `plan_json` and `version`, and set `last_edit_at = now` only when the new JSON string differs from the stored one.
  - `addParticipant(db, { planId, tokenHash, name, isFacilitator, now, max }): { id }`: throws `PlanFullError` (exported) when the plan already has `max` participants. A Facilitator gets the plan's current `facilitator_gen`; otherwise null.
  - `findParticipant(db, planId, tokenHash): { id, name } | null`
  - `isFacilitator(db, participantId): boolean`: compares the participant's gen with the plan's gen.
  - `promoteToFacilitator(db, participantId): void`
  - `rotateTeamSecret(db, { planId, participantId, teamSecret }): boolean`: one transaction. Returns false and writes nothing unless `isFacilitator`.
  - `rotateFacilitator(db, { planId, participantId, facilitatorHash }): boolean`: one transaction. Check the role, then `facilitator_gen += 1`, set the hash, and stamp the requester with the new gen.
  - `deletePlan(db, id): boolean`
  - `deleteIfIdle(db, id, cutoff): boolean`: `DELETE … WHERE id = ? AND last_edit_at <= ?`.
  - `listIdlePlanIds(db, cutoff): string[]`
  - `countPlans(db): number`
- Produces (`server/rooms.js`): `applyOp(db, room, op, limits, { now, cutoff })` returns the existing `OpResult` or `{ ok: false, closed: true, reason: "closed" }`. `room` is `{ id, doc, version }`.

- [ ] **Step 1: Write failing tests** in `tests/plans-db.test.js`. Use `openDb(":memory:")`. Test names and assertions:
  - `"secrets have the documented shapes"`: `newSecret()` matches `/^[A-Za-z0-9_-]{43}$/`; `newPlanId()` matches `/^[A-Za-z0-9_-]{22}$/`; `matchesHash(s, hashSecret(s))` is true; `matchesHash(42, h)` is false.
  - `"createPlan stores the team secret plaintext and only the facilitator hash"`: `loadPlanMeta` returns the team secret, and the facilitator hash differs from the raw secret.
  - `"an identical commit does not move last_edit_at"`: create at now=1000. Commit the same doc at now=2000, and `lastEditAt` stays 1000. Commit a changed title at now=3000, and it becomes 3000.
  - `"a commit at or past the cutoff is gone and writes nothing"`: last edit 1000, cutoff 1000, returns `"gone"`, and the version is unchanged.
  - `"a commit on a deleted plan is gone"`
  - `"deleteIfIdle keeps a plan edited after the cutoff"`: returns false, and the row stays.
  - `"deleting a plan deletes its participants"`
  - `"addParticipant refuses past max"`: with `max: 2`, the third call throws `PlanFullError`.
  - `"rotateFacilitator: the second of two racing rotations is refused"`: facilitators A and B. A rotates (true); B rotates (false); `isFacilitator(B)` is false; `isFacilitator(A)` is true.
  - `"rotateTeamSecret refuses a non-facilitator"`
- [ ] **Step 2: Run** `node --test tests/plans-db.test.js`. Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `server/secrets.js` and `server/db.js` per the Interfaces. `crypto.randomBytes(n).toString("base64url")`; `timingSafeEqual` on equal-length buffers.
- [ ] **Step 4: Change `applyOp`** to call `commitPlan(db, room.id, next, newVersion, clock)`. On `"gone"`, return `{ ok: false, closed: true, reason: "closed" }` and leave `room` untouched. Update the four existing test files and the audit script to the new API: the script reads `plans`, and keeps its validation behaviour and report.
- [ ] **Step 5: Run** `npm test` and `npm run typecheck`. Expected: the new and updated suites pass. Suites that still use sockets and `/rooms` are expected to fail until Task 3. **Record the failing file list in the commit message.** Task 3 must end with it empty.
- [ ] **Step 6: Commit:** `feat(db): plans and participants storage, idle-aware commit`

### Task 2: Turnstile-checked plan creation

**Files:**
- Create: `server/turnstile.js`, `server/client-address.js`, `server/create-plan.js`, `tests/create-plan.test.js`
- Modify: `server/limits.js`, `server/server.js` (mount the routes; delete `mountCreateRoom` and `initialDoc` moves to `create-plan.js`)

**Interfaces:**
- Consumes: Task 1 `createPlan`, `addParticipant`, `countPlans`, `newSecret`, `newPlanId`, `hashSecret`.
- Produces:
  - `createTurnstileVerifier({ secret, expectedHostname, fetchImpl?, timeoutMs? }): (token, remoteip) => Promise<{ ok: true } | { ok: false, reason: "rejected" | "unavailable" }>`: Retro's fail-closed logic, ported to ESM.
  - `readTurnstileConfig(env): { siteKey, secret, expectedHostname }`: throws if `TURNSTILE_SITE_KEY` or `TURNSTILE_SECRET_KEY` is missing. `expectedHostname` defaults to `"sprintplan.uk"`.
  - `clientAddress(req): string`: if `req.socket.remoteAddress` is `127.0.0.1` or `::1` and the `x-real-ip` header is a single value, return that header. Otherwise return the socket address.
  - `mountCreatePlan(app, { db, limits, verifyTurnstile, siteKey, now })`
  - `POST /api/plans` takes `{ planName, yourName, turnstileToken, plan? }` and returns 201 `{ planId, teamSecret, facilitatorSecret, participantToken }`.
  - `GET /api/config` returns `{ turnstileSiteKey }`.
- New `LIMITS` keys:

  | Key | Value |
  |---|---|
  | `maxPlanNameLength` | 80 |
  | `maxConcurrentTurnstile` | 20 |
  | `createPerAddressPerHour` | 10 |
  | `createGlobalPerHour` | 200 |
  | `maxLivePlans` | 5000 |
  | `maxParticipantsPerPlan` | 200 |
  | `planIdleMs` | `30 * 24 * 3600 * 1000` |

  Remove `roomsPerUserPerHour`.

Order inside the route:
1. `express.json({ limit: limits.maxCreateBodyBytes })`
2. Shape check. `planName` and `yourName` are trimmed, non-empty strings within their max lengths. `turnstileToken` is a non-empty string of at most 2048 chars. `plan` is absent or an object. Failure → 400 `invalid_request`.
3. Per-address and global hourly windows → 429 `rate_limited`.
4. `countPlans >= maxLivePlans` → 503 `at_capacity`.
5. Concurrent-verification ceiling → 503 `busy`.
6. Turnstile. Rejected → 403 `turnstile_rejected`. Unavailable → 503 `turnstile_unavailable`.
7. `initialDoc(plan)`, then set `meta.title = planName`, then check the size. Too large → 413 `too_large`. Invalid → 400 `invalid_plan`.
8. In one transaction: `createPlan` and `addParticipant(isFacilitator: true)`.
9. Record the rate-limit events only on success.

`initialDoc` anchors a blank plan at `nextMonday(today)` (server clock), not the hard-coded `"2026-01-05"`.

- [ ] **Step 1: Write failing tests** in `tests/create-plan.test.js`. Use an injected `verifyTurnstile` stub, and `startServer` with `serveStatic: false`.
  - `"creates a plan whose facilitator secret and participant token authenticate"`: 201. The secrets match the 43-char shape. `loadPlanMeta` facilitatorHash equals `hashSecret(facilitatorSecret)`. `findParticipant(…hashSecret(participantToken))` exists, and `isFacilitator` is true.
  - `"the plan name becomes the plan title, stored literally"`: `planName: '<b>Q1 "plan" 🚀</b>'` → `loadPlan(...).doc.meta.title === '<b>Q1 "plan" 🚀</b>'`.
  - `"a saved board seeds the plan"`: post the inner plan from the existing `populatedPlan()` fixture (moved from `mp4-collab-bridge.test.js`, which is then deleted). The story and its placement are present.
  - `"turnstile rejected → 403, unavailable → 503, nothing created"`: `countPlans` is 0.
  - `"missing yourName → 400 before turnstile is called"`: the stub's call count is 0.
  - `"the 11th creation from one address in an hour → 429"`: inject `now`.
  - `"x-real-ip is trusted only from loopback"`: a unit test of `clientAddress` with fake `req`s.
  - `"a body over the limit → 413 before turnstile"`
  - `"GET /api/config returns the site key"`
- [ ] **Step 2: Run** `node --test tests/create-plan.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** per the Interfaces and order above.
- [ ] **Step 4: Run** `node --test tests/create-plan.test.js tests/plans-db.test.js`. Expected: PASS. Then run `npm run typecheck`.
- [ ] **Step 5: Commit:** `feat(server): Turnstile-checked anonymous plan creation`

### Task 3: Hello authentication and admission; Suite auth removed

**Files:**
- Create: `server/hello.js`, `tests/helpers/plan-harness.js`, `tests/hello-auth.test.js`
- Rewrite: the upgrade and connection path of `server/server.js`. Rename `startSpikeServer` → `startServer`.
- Delete: `server/auth.js`, `server/auth-seam.js`, `bin/install-auth-client.sh`, `tests/mp2-company-auth.test.js`, `tests/mp4-collab-bridge.test.js`, and every `/auth/*`, `/auth-client/*`, `/api/heartbeat` route
- Modify (move onto the harness): `tests/spike-multiplayer.test.js`, `tests/mp1-integration.test.js`, `tests/mp5-presence.test.js`, `tests/phase2-build1-deps-room-sync.test.js`, `tests/phase2-build5-cursors.test.js`, `tests/rooms-limits.test.js`, `tests/rooms-keepalive.test.js`, `tests/rooms-crash-survival.test.js`, `tests/mp6-deploy.test.js`

**Interfaces:**
- Consumes: Task 1 db and secrets; Task 2 `clientAddress`.
- Produces (wire protocol, all JSON text frames):
  - Client → server, first frame only:
    ```
    { type: "hello", planId, name?, participantToken?, teamSecret?, facilitatorSecret? }
    ```
    At least one credential is required. `name` is required when there is no `participantToken`.
  - Server → client on success:
    ```
    { type: "welcome", participantId, isFacilitator, participantToken?, teamLink? }
    ```
    then the existing `state` frame, then `presence`. `participantToken` is present only when newly issued. `teamLink` is `"/plan/<id>#t=<teamSecret>"` (a path; the client prefixes `location.origin`) and is sent only to Facilitators.
  - Server → client on failure: `{ type: "refused", reason: "not_found" | "full" | "busy" }`, then close code 1008.
- Produces (`server/hello.js`):
  - `parseHello(raw: string, limits): HelloMsg | null`: rejects anything over `limits.maxHelloBytes`, a wrong type, non-string fields, a malformed id or secret shape, or a name that is empty after trimming or longer than `maxNameLength`.
  - `admitHello(db, msg, { now, limits }): { ok: true, participantId, isFacilitator, participantToken? } | { ok: false, reason }`.
    - Credentials are checked against `loadPlanMeta`.
    - A participant token wins for identity. A Facilitator secret in the same hello promotes that participant.
    - Without a token, a new participant is created. It is a Facilitator if a valid Facilitator secret was presented.
    - Expiry is checked first: `lastEditAt <= now - planIdleMs` → `{ ok: false, reason: "expired" }`. The server then calls `hub.close` (wired in Task 4) and sends `not_found`.
    - Every credential mismatch → `not_found`. `PlanFullError` → `full`.
- Produces (`tests/helpers/plan-harness.js`):
  - `startTestServer(opts?): Promise<{ server, db, httpUrl, wsUrl }>`: `verifyTurnstile` is stubbed to ok, and `allowedOrigins: ["http://test.local"]`.
  - `seedPlan(db, doc?): { planId, teamSecret, facilitatorSecret }`
  - `join(wsUrl, hello, { origin? }): Promise<{ ws, welcome, state, next(type, timeoutMs?) }>`
- New `LIMITS` keys:

  | Key | Value |
  |---|---|
  | `helloTimeoutMs` | 5000 |
  | `maxHelloBytes` | 4096 |
  | `unauthPerAddress` | 20 |
  | `unauthGlobal` | 500 |

Upgrade path, in order:
1. The Origin header is in `allowedOrigins` (from `startServer({ allowedOrigins })`). Missing or other → `refuse(403)`.
2. The upgrade token bucket and pending ceiling, unchanged.
3. Unauthenticated caps by `clientAddress` and globally → `refuse(503)`.
4. `handleUpgrade`, then start the hello timer. The first frame must parse as a hello, or the socket is closed with 1008.
5. `admitHello`.
6. `hub.reserve` / `hub.attach`, as today.
7. `ws.meta` gains `participantId` and loses `session` and `identity`.

Presence frames drop `identity`.

- [ ] **Step 1: Write the harness and failing tests** in `tests/hello-auth.test.js`:
  - `"team secret + name admits a new participant and issues a token"`: the welcome has `participantToken` and `isFacilitator: false`, with no `teamLink`, then a `state` frame follows.
  - `"a returning participant token rejoins as the same participant without a new row"`: same `participantId`, no `participantToken` in the welcome, and the participant count is unchanged (Review Focus 2).
  - `"facilitator secret admits as facilitator and the welcome carries the team link"`: `teamLink === "/plan/<id>#t=<teamSecret>"`.
  - `"wrong secret, unknown plan and malformed hello all refuse not_found"`: three cases, the same frame each time.
  - `"no hello within helloTimeoutMs closes 1008"`: override with `helloTimeoutMs: 100`.
  - `"an op before hello is not applied"`: the plan version is unchanged.
  - `"missing or foreign Origin is refused at upgrade"`: the upgrade fails with 403; the allowed origin succeeds.
  - `"a hello over maxHelloBytes is refused"`
  - `"the 21st unauthenticated socket from one address is refused"`
  - `"the participant cap refuses full"`: `maxParticipantsPerPlan: 1`, with a second new joiner.
- [ ] **Step 2: Run** `node --test tests/hello-auth.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `server/hello.js` and the server upgrade path. Delete the auth modules and routes listed above, and remove `@suite/auth-client` from `package.json` if present.
- [ ] **Step 4: Move every socket test listed under Files onto the harness.** Preserve each test's assertions: only the setup and join change. Delete assertions that exist only for company or verified identity.
- [ ] **Step 5: Run** `npm test` and `npm run typecheck`. Expected: all suites PASS, and the failing list recorded in Task 1 is empty.
- [ ] **Step 6: Commit:** `feat(server): hello-authenticated joins; remove Suite auth`

### Task 4: Close and idle expiry through the hub

**Files:**
- Modify: `server/room-hub.js`, `server/server.js` (expiry sweep timer; closed op results; lazy close at admission)
- Create: `tests/close-expiry.test.js`

**Interfaces:**
- Consumes: Task 1 `deletePlan`, `deleteIfIdle`, `listIdlePlanIds`, `commitPlan`; Task 3 harness.
- Produces:
  - `hub.close(id: string, { idleCutoff?: number }): boolean`. Steps, in order:
    1. Mark `id` closing; `reserve(id)` returns false while closing.
    2. `deleteIfIdle(db, id, idleCutoff)` when `idleCutoff` is given; otherwise `deletePlan`.
    3. If no row was deleted, clear the closing mark and return false.
    4. Broadcast `{ type: "closed" }`.
    5. Close every socket with 1000.
    6. Evict the cache entry and clear the closing mark.
    7. Return true.
  - `hub.membersOf(id, participantId): WebSocket[]`
  - `sweepIdlePlans({ hub, db, now, limits }): number`: calls `hub.close(id, { idleCutoff })` for each id in `listIdlePlanIds`, and returns the number closed. `startServer` runs it every `limits.idleSweepMs` (new LIMITS key: 3_600_000) and clears the timer in `close()`.
  - An op whose `applyOp` returns `closed: true` calls `hub.close(id)` (unconditional: the row is already gone or expired) instead of nacking.

- [ ] **Step 1: Write failing tests** in `tests/close-expiry.test.js`, using the harness and an injected `now`:
  - `"close broadcasts closed, closes sockets and deletes the plan"`: two joined clients both get `{type:"closed"}` and then a close event. `loadPlanMeta` is null.
  - `"a join racing a close is refused not_found"`: call `hub.close` and a `join` in the same tick; the join gets `refused`.
  - `"an edit racing a close is never acked"`: send an op, then close in the same tick. The client receives `closed` and no `op` ack for its opId after it.
  - `"an edit at the idle cutoff is refused and closes the plan"`: last edit at t0, op at `t0 + planIdleMs`. The client gets `closed`, and the version is unchanged.
  - `"the sweep keeps a plan edited after the cutoff was read"`: calling `hub.close(id, { idleCutoff })` after a fresh edit returns false, the sockets stay open, and a later op is acked.
  - `"joining an expired plan refuses not_found and deletes it"`
  - `"repeated identical SET_PLAN_TITLE and EDIT_EPIC ops do not extend retention"`: `lastEditAt` is unchanged after each.
- [ ] **Step 2: Run** `node --test tests/close-expiry.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** per the Interfaces.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(server): close and 30-day idle expiry through the hub`

### Task 5: Facilitator commands

**Files:**
- Create: `server/commands.js`, `tests/facilitator-commands.test.js`
- Modify: `server/server.js` (route `type: "command"` frames)

**Interfaces:**
- Consumes: Task 1 `isFacilitator`, `rotateTeamSecret`, `rotateFacilitator`; Task 4 `hub.close`, `hub.membersOf`.
- Produces (wire):
  - Client → server: `{ type: "command", reqId, name: "close" | "newTeamLink" | "newFacilitatorLink" }`, where `reqId` is a string of at most 64 chars.
  - Server → requester: `{ type: "commandResult", reqId, ok: true, link? }` or `{ type: "commandResult", reqId, ok: false, reason: "forbidden" | "failed" }`. `link` is a path: `"/plan/<id>#t=…"` for `newTeamLink` and `"/plan/<id>#f=…"` for `newFacilitatorLink`.
  - On `newTeamLink`: every connected Facilitator socket gets `{ type: "teamLink", link }`.
  - On `newFacilitatorLink`: every connected socket whose participant is no longer a Facilitator gets `{ type: "role", isFacilitator: false }`.
- `handleCommand(ctx, ws, msg): void`. Every command first runs `isFacilitator(db, ws.meta.participantId)`; if that fails, the result is `forbidden`. Commands spend the op bucket.

- [ ] **Step 1: Write failing tests** in `tests/facilitator-commands.test.js`:
  - `"a non-facilitator's close is forbidden and the plan survives"`
  - `"newTeamLink: the old team secret no longer admits, joined members stay, facilitators receive the new link"`
  - `"newFacilitatorLink demotes the other facilitator live"`: two Facilitator participants, A and B. A rotates. B gets `role false`, and B's next `close` is `forbidden` (Review Focus 1).
  - `"sockets sharing one participant token are demoted together"`: two sockets with the same token. After a rotation from a third participant, both get `role false`.
  - `"a demoted socket's cached state is not trusted"`: demote via the db directly, without a `role` frame. The next command is still `forbidden`.
  - `"the old facilitator link no longer promotes after rotation"`
- [ ] **Step 2: Run** `node --test tests/facilitator-commands.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** `server/commands.js` and wire it into `handleMessage`.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(server): facilitator close, new team link, new facilitator link`

### Task 6: Export escaping fixes and Copy for Confluence model

**Files:**
- Modify: `public/js/report.js`, `tests/report.test.js`
- Create: `public/js/confluence.js`, `tests/confluence.test.js`

**Interfaces:**
- Consumes: `reportModel(state)` (existing).
- Produces: `toConfluenceHtml(model): string`. The output is:
  - an `<h1>` with the plan title;
  - per sprint: an `<h2>` with "Sprint N (start – end)" and the committed/capacity points, then a `<table>` with header row Story | Epic | Points | Blocked by. Stretch stories are marked "(stretch)" after the title.
  - a final "Backlog" `<h2>` and table.

  Every interpolated value goes through `report.js`'s existing HTML escaper; export it if needed.
- The plain-text clipboard flavour is the existing `toMarkdown(model)`.

- [ ] **Step 1: Write failing tests:**
  - `report.test.js` `"CSV neutralises formula-leading cells"`: titles `=1+1`, `+x`, `-x`, `@x`, `\tx` and `\rx` come out prefixed with `'`, and the ordinary quoting rules still apply.
  - `report.test.js` `"HTML export escapes every date"`: feed a model whose sprint dates contain `<script>`. The output contains `&lt;script&gt;` and no `<script>`.
  - `confluence.test.js` `"escapes titles, epics and names"`: the plan title `<b>"x"</b> 🚀` is escaped and the emoji is kept.
  - `confluence.test.js` `"one table per sprint plus backlog, with the documented columns"`
  - `confluence.test.js` `"stretch and blocked-by are shown"`
- [ ] **Step 2: Run** `node --test tests/report.test.js tests/confluence.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit:** `fix(report): CSV formula and HTML date escaping; add Confluence model`

### Task 7: Board client: hello session, room-only boot, Suite leftovers removed

**Files:**
- Create: `public/js/session.js`, `tests/session.test.js`, `public/board.html` (moved from `public/index.html`; `index.html` becomes a placeholder until Task 9)
- Modify: `public/js/sync-client.js`, `tests/sync-client.test.js`, `public/js/main.js`, `server/server.js` (when `serveStatic`, serve `board.html` for `GET /plan/:id`)
- Delete: `public/js/auth-gate.js`, `suite-urls.js`, `logout.js`, `collaborate.js`, `resume-prompt.js`, plus `tests/auth-gate.test.js`, `tests/logout.test.js`, `tests/suite-urls.test.js`. Also delete from `board.html`: the boot overlay, Sprint Suite link, Log out, Collaborate live, Load demo, Clear plan, Import board and the file input. Keep Download board and the Export menu.

**Interfaces:**
- Produces (`public/js/session.js`, DOM-free apart from `location`, `history` and `localStorage`, all passed in for tests):
  - `planIdFromPath(pathname): string | null`: `/plan/<22-char id>`.
  - `readAndStripFragment(loc, hist): { teamSecret?, facilitatorSecret?, malformed?: true }`: Retro's `session.js` logic with keys `t` and `f`. It strips the fragment before any `await`.
  - `loadToken(store, planId)` / `saveToken(store, planId, token)` / `clearToken(store, planId)`: key `sprintplan:pt:<planId>`.
  - `loadName(store)` / `saveName(store, name)`: key `sprintplan:name`.
- Produces (`sync-client.js`):
  - `createRoomStore({ transport, hello, onWelcome, onRefused, onClosed, onRole, onTeamLink, onCommandResult, onNack, onPresence, onCursor, onDisconnect })`. The transport sends `hello` as its first frame on open.
  - `store.command(name): Promise<{ ok, link?, reason? }>`: resolved by `reqId`.
  - `store.isClosed(): boolean`: after `closed`, `dispatch` is a no-op.
- Boot in `main.js`, in order:
  1. Read the plan id from the path; read and strip the fragment.
  2. Load the stored token and the stored name.
  3. Prompt for a name only when there is no token and no stored name (the existing `promptForName`).
  4. Build the hello.
  5. On `welcome`: save the issued token and name, and remember `isFacilitator` and `teamLink` for Task 8.
  6. On `refused not_found`: clear the token, render the not-found state ("This plan doesn't exist or has been closed." plus a "Start a new plan" link to `/`), and open no board.
  7. A missing or invalid plan id, or a malformed fragment with no stored token, also renders the not-found state.

- [ ] **Step 1: Write failing tests:**
  - `session.test.js` `"strips the fragment and reads t and f"`
  - `session.test.js` `"a truncated secret is malformed"`: a 42-char secret (Review Focus 3).
  - `session.test.js` `"planIdFromPath rejects other paths"`
  - `session.test.js` `"token round-trips per plan"`
  - `sync-client.test.js` `"sends hello first and routes welcome, refused, closed, role and teamLink to their callbacks"`
  - `sync-client.test.js` `"dispatch after closed sends nothing"`
  - `sync-client.test.js` `"command resolves by reqId"`
- [ ] **Step 2: Run** `node --test tests/session.test.js tests/sync-client.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the modules. Remove local mode from `main.js`: `STORAGE_KEY` autosave, `classifySave`, the resume and invalid prompts, the demo, clear and import wiring, the entry gate and the suite heartbeat. `createStore` stays because tests and reducers use it. Remove `room=` query handling.
- [ ] **Step 4: Browser check (Playwright, headless).** Start `SERVE_STATIC=1` dev with a stub Turnstile verifier (`TURNSTILE_TEST_BYPASS=1`, honoured **only** when `NODE_ENV !== "production"`, and `start.js` refuses the combination). Seed a plan via `POST /api/plans`. Then:
  - (a) Open the team link: name prompt, board renders, URL has no fragment.
  - (b) Reload: no name prompt, same participant in presence.
  - (c) Open `/plan/<id>#t=short`: not-found state shown, no console errors.
  - (d) Open a closed plan's link: not-found state.

  Save screenshots in the scratchpad.
- [ ] **Step 5: Run** `npm test` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit:** `feat(client): hello-authenticated board; remove solo mode and Suite UI`

### Task 8: Facilitator UI, close dialog, Copy for Confluence

**Files:**
- Create: `public/js/facilitator.js`
- Modify: `public/board.html`, `public/js/main.js`, `public/css/plan.css` (functional styling only; stage 4 restyles)

**Interfaces:**
- Consumes: Task 7 `store.command`, `onWelcome`, `onRole`, `onTeamLink`, `isClosed`; Task 6 `toConfluenceHtml`, `toMarkdown`, `reportModel`.
- Produces: `wireFacilitator({ store, getPlan, flash, origin }): { setRole(isFacilitator: boolean, teamLink?: string), setTeamLink(link: string) }`.
- UI:
  - **Facilitator controls** in the topbar, hidden unless the role is Facilitator: **Share** (a dialog with the team link and a copy button), and a **Facilitator ▾** menu with *New share link*, *New Facilitator link* and *Close plan*.
  - **New share link** confirms ("The current link will stop admitting new people. People already in the plan stay."), then shows the new link.
  - **New Facilitator link** confirms ("Anyone else with Facilitator access loses it."), then shows the link with "Keep this private".
  - **Close plan** opens a dialog with Markdown, HTML, CSV and Copy for Confluence buttons, then a danger button "Close plan for everyone".
  - **Copy for Confluence** is also an item in the Export menu, for everyone. It does `navigator.clipboard.write` with `text/html` (`toConfluenceHtml`) and `text/plain` (`toMarkdown`). On failure, it falls back to a dialog with a contentEditable region holding the HTML and the instruction "Select all and copy, then paste into Confluence."
  - **Closed overlay**: non-dismissable, `z-index` above every modal, with the text "This plan has been closed." and a "Start a new plan" link to `/`. It's shown on `closed` and on a refused reconnect.
  - **Role lost**: hide the controls and flash "You're no longer a Facilitator on this plan."

- [ ] **Step 1: Browser check script first** (Playwright). Two contexts: A, the Facilitator via the `#f=` link, and B, a member via the `#t=` link.
  - B sees no Share or Facilitator controls.
  - A opens Share and the link has the same origin.
  - A runs New share link; B stays connected; a fresh context on the old link gets not-found.
  - B opens the card editor; A closes the plan; B's overlay is visible above the editor and B's edit attempt sends nothing (Review Focus 4).
  - A third context C becomes a second Facilitator and runs New Facilitator link; A's controls disappear without a reload.
  - Copy for Confluence is called with a stubbed `navigator.clipboard` and the HTML flavour contains `<table>`.

  Run it and expect FAIL.
- [ ] **Step 2: Implement** `facilitator.js` and the wiring.
- [ ] **Step 3: Run** the browser check. Expected: PASS, with screenshots saved.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(client): facilitator controls, close dialog, Copy for Confluence`

### Task 9: Splash page, Licence and Privacy

**Files:**
- Rewrite: `public/index.html`
- Create: `public/js/splash.js`, `public/js/turnstile-widget.js` (ES-module port of `/var/www/scrumpoker/public/js/turnstileWidget.js`), `public/js/licence-modal.js`, `public/js/licence-text.js`, `public/js/privacy-modal.js` (ports of Poker's, with Plan's wording), `public/privacy.html`, `tests/splash-logic.test.js`
- Modify: `server/middleware/securityHeaders.js` (CSP adds `https://challenges.cloudflare.com` to `script-src` and `frame-src`, matching Retro's `lib/app.js`), `tests/security-headers.test.js`

**Interfaces:**
- Consumes: Task 2 `POST /api/plans`, `GET /api/config`; Task 7 `saveToken`, `saveName`; the existing `extractPlan` and `migratePlan` in `plan-io.js`.
- Produces (pure, in `splash.js`, exported for tests):
  - `savedBoardFromStorage(raw: string | null): { ok: true, plan } | { ok: false }`: the old `sprintplan:board` `{savedAt, plan}` envelope, via the same extraction rules `classifySave` used.
  - `savedBoardFromFile(parsed: unknown): { ok: true, plan } | { ok: false, reason }`: the `{app, plan, …}` file envelope, via `extractPlan(…, "file")`.
- Page:
  - Plan name and Your name fields, an optional "Start from a saved board file" (file input), and "Start from the plan saved in this browser" (a checkbox shown only when `savedBoardFromStorage` is ok).
  - The Turnstile widget, and a Create plan button that stays disabled until the widget yields a token.
  - The footer has Privacy and License Terms links that open pop-ups.
- On 201:
  1. `saveToken`, `saveName`.
  2. Put `{ facilitatorSecret, teamSecret }` in `sessionStorage["sprintplan:new:<planId>"]`.
  3. Navigate to `/plan/<id>`.
  4. Task 8's `wireFacilitator` reads and deletes that key once, and opens the one-time links panel: team link and Facilitator link with copy buttons, and "Keep the Facilitator link private: it lets you close the plan."
- Errors map to inline messages:

  | Error | Message |
  |---|---|
  | 403 | "The security check failed. Please try again." (and the widget resets) |
  | 429 | "Too many plans created from here. Try again later." |
  | 503 | "Plan creation is busy. Try again in a minute." |
  | 400/413 on a file | the reason from the server |

- Privacy text covers:
  - What's stored: plan contents, names, the team link secret, and hashed Facilitator and participant secrets.
  - Until when: until the plan is closed or 30 days without edits.
  - That Cloudflare Turnstile runs on creation.
  - What the browser keeps: participant token and name per plan.
  - A placeholder sentence on backup retention, marked `TODO(stage 5)`. The cutover plan fills it from the box's real retention.

- [ ] **Step 1: Write failing tests** in `tests/splash-logic.test.js`:
  - `"reads the old localStorage envelope"`
  - `"rejects a malformed localStorage save"`
  - `"reads a downloaded board file"`
  - `"rejects a foreign JSON file with a reason"`

  In `tests/security-headers.test.js`: `"CSP allows the Turnstile origin for script and frame"`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the page and modules.
- [ ] **Step 4: Browser check:** create a plan from the splash with `TURNSTILE_TEST_BYPASS=1`.
  - The links panel shows both links once, and a reload doesn't show it again.
  - With a `sprintplan:board` key seeded, the checkbox appears and the plan arrives with its stories.
  - The Privacy and Licence pop-ups open and close with Escape.

  Save screenshots.
- [ ] **Step 5: Run** `npm test` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit:** `feat: splash page with Turnstile, licence and privacy`

### Task 10: Service config and deploy files

**Files:**
- Modify: `server/start.js`, `deploy/apache-sprintplan-rooms.conf`, `deploy/sprintplan.uk.conf`, `deploy/sprintplan-rooms.service`, `README.md`, `tests/mp6-deploy.test.js`

**Interfaces:**
- `start.js` reads:
  - `PORT`, `ROOMS_DB` (now the plans db path);
  - `PUBLIC_ORIGIN` (comma list, required);
  - `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` (required unless the `TURNSTILE_TEST_BYPASS=1` and non-production dev path);
  - `TURNSTILE_EXPECTED_HOSTNAME`.

  It exits non-zero with a one-line message naming the missing variable.
- Apache:
  - `RewriteRule ^/plan/[A-Za-z0-9_-]{22}$ /board.html [L]` on the static side.
  - `ProxyPass /api/` to `:3014`.
  - The websocket rewrite stays.
  - Remove the `/rooms`, `/auth/`, `/auth-client/` and `/api/heartbeat` proxies.
  - `RequestHeader set X-Real-IP "%{REMOTE_ADDR}s"` overwrites any client value.
  - The CSP header gains the Turnstile origin in `script-src` and `frame-src`.
- The systemd unit documents the new env vars and keeps its hardening.

- [ ] **Step 1: Update `tests/mp6-deploy.test.js`** to assert the new deploy facts:
  - the apache conf contains the `/plan/` rewrite, the `X-Real-IP` overwrite and `/api/`, and does not contain `/auth/`;
  - `start.js` refuses to start without `PUBLIC_ORIGIN`: spawn it with an empty env and expect exit 1 and stderr naming the variable;
  - `start.js` refuses `TURNSTILE_TEST_BYPASS=1` with `NODE_ENV=production`.
- [ ] **Step 2: Run** `node --test tests/mp6-deploy.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement**, and update the README's run and deploy sections. Remove the Suite-gating text.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit:** `chore(deploy): standalone service config and apache routing`

### Task 11: Stage review

- [ ] **Step 1:** Open the TagTeam debate "Code review and security audit: standalone stages 1–2". Give it:
  - the commit range;
  - the files touched;
  - the purpose;
  - a request to check correctness, access control (hello, Facilitator commands, Origin), input handling, injection (exports, Confluence), secrets (fragment, storage, logs) and error paths.
- [ ] **Step 2:** Answer every defect it names: fix it, with a test, or rebut it. Record the result in the transcript.
- [ ] **Step 3:** Open the PR with `gh pr create --repo Sprint-Suite/plan --head <branch>`. The body says what changed, why, and what breaks if it is undone. **Do not deploy.** Deployment is the stage 5 plan.
