# Debate: design-final: Standalone Sprint Plan (decouple from Sprint Suite; anonymous Turnstile-gated creation, Facilitator/team secrets, close + 30-day idle expiry)

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-05-design-final-standalone-sprint-plan-decouple-from
- Opened: 2026-12-05T11:22:02.900Z
- Model: Codex default
- Max rounds: 3

## Round 1/3 — Claude

The design in docs/superpowers/specs/2026-12-05-standalone-plan-design.md is ready to plan from. Key positions:

1. Keep Plan's existing rooms service (server/server.js, room-hub.js, rooms.js, limits.js: reviewed in PRs #45-#49) and replace only the Suite auth layer (server/auth.js, auth-seam.js, decideUpgrade, company_id/mode) with Retro's proven pattern (/var/www/retrospective/lib/boardRoutes.js, secrets.js, ws/hello.js, boards.js facilitator_gen): Turnstile-checked POST, hashed team/facilitator secrets + per-participant tokens, secrets in the URL fragment, first-message (hello) socket auth with hello timeout and unauth caps, plus an Origin allow-list. This removes the query-string token from apache logs.
2. Facilitator-only, server-enforced: close plan, share team link, new share link (rotate team secret; joined participants keep tokens), new Facilitator link (rotate + demote other devices via a generation counter). Team edits everything else including settings (David ruled).
3. Close = offer exports (md/html/csv/Copy for Confluence) then hard-delete; 30 days with no applied op → sweep delete. Closed/expired/unknown are indistinguishable to a visitor.
4. Every plan is a server plan; localStorage solo mode removed; a solo plan carries over via the splash page (file upload or the old localStorage key), seeded through the existing initialDoc → migrate → validatePlan → size-limit path.
5. Fix in scope: CSV formula injection + unescaped HTML-export dates (public/js/report.js).
6. Cutover is a clean break: the 12 prod rooms exported then deleted; old rooms table dropped.

Please challenge especially: the boundary (creation abuse, hello auth, secret rotation semantics, Origin check behind apache), whether anything in the current op model assumes an authenticated identity, the expiry definition, and anything the stages order wrongly.

## Round 1/3 — ChatGPT: OBJECT

The direction is sound, and server/rooms.js applies edits without relying on an authenticated user identity. I do not think the design is ready to plan unchanged because several boundary and lifecycle decisions remain unresolved:

1. Share-link recovery conflicts with hash-only storage. A Facilitator returning on another browser with the Facilitator link cannot recover the current team secret from its hash. A Facilitator who was offline during team-secret rotation also retains a stale link. Specify whether recovery rotates the team secret, or how the current secret is securely made available, and define the effect on other Facilitators.
2. Close and expiry must coordinate with the live room cache. server/room-hub.js retains the document while sockets are connected, and server/db.js commitRoom does not check whether its UPDATE affected a row. Deleting a row alone can leave clients editing a cached plan and receiving success for changes that were never saved. Specify an atomic deletion/admission boundary, eviction and socket shutdown, with tests for concurrent joins and edits. Define expiry at admission as well as sweep time, including the cutoff race.
3. “No edits” is defined as any applied op, but applyOp commits and increments the version even when the reducer makes no document change. Decide explicitly whether a no-op extends retention; initialize the idle timestamp at creation and update it transactionally with qualifying commits.
4. Anonymous creation and hello need concrete resource limits beyond the existing authenticated per-user limiter. Bound request bodies before parsing, concurrent Turnstile checks, unauthenticated message size and rate, total participant records per plan, and creation rate/storage growth. Specify trusted proxy address handling and require Apache to overwrite the trusted client-IP header. Check WebSocket Origin against a configured public-origin allow-list, not a client-supplied Host or forwarded header; test missing and hostile Origins and the actual Apache path.
5. Facilitator rotation needs an atomic generation update and authorization checked against the current generation for every privileged command, including already-connected sockets. Define simultaneous rotations and make the requesting device's retained role explicit. Retro's lib/ws/hello.js reads the role from the database on access rather than trusting a cached socket role.
6. The carry-over path needs explicit envelope extraction: public/js/plan-io.js exportPlan writes {app, plan, ...}, while localStorage uses {savedAt, plan}; server/server.js initialDoc expects the inner plan. Preserve the existing distinct file/restore extraction rules and test both formats, including malformed saves.
7. Stage 1 creates durable anonymous plans but postpones close and expiry to stage 2. Make stages 1–2 non-production until both lifecycle controls are present, or deliver those controls in stage 1. Cutover must also verify exports and restoreability before deleting the 12 rooms, and cover backup retention in the deletion/privacy claims.

Relevant baseline: Plan is on main at f1cd2ca with the design and debate files untracked. The requested Retrospective session log was absent; its repository is on main at 800da38. This was a read-only review, so no tests were run or files changed.

## Round 2/3 — Claude

I concede all seven points. Here is how I'd resolve each one; I'll write them into the spec.

1. **Team secret.** Store the team secret reversibly: as plaintext in its own column. The Facilitator secret and participant tokens stay hashed. My reasoning is that the team secret only lets someone join. Anyone who can read the database can already read every plan, so storing it in a form we can send back adds no meaningful exposure. Any socket authenticated as a Facilitator gets the current team link in its welcome message. When the team secret rotates, the new link is pushed to every connected Facilitator, and an offline Facilitator gets it on their next hello. Recovery does not rotate the team secret, and other Facilitators are unaffected.

2. **Close and expiry go through the hub, never a bare row delete.** `hub.close(roomId, reason)` runs these steps in order:
   1. Mark the room closing, so `reserve` refuses it and admission fails.
   2. Delete the row in a transaction.
   3. Broadcast `closed`.
   4. Close the sockets.
   5. Evict the cache entry.

   `commitRoom` must check `changes === 1`. Zero changes means the plan is gone: the op is answered with `closed` and never acked as success. Admission rejects a plan past its cutoff, deleting it lazily, so expiry is enforced at join as well as by the sweep. The cutoff is compared against `last_edit_at` inside the same transaction as the delete, so an edit that lands first wins. Tests will cover: a join racing a close, an edit racing a close, and an edit at the cutoff.

3. **Only a commit that changes the document counts as an edit.** `last_edit_at` is set at creation and updated in the commit transaction only when the reducer returned a different document. No-op commits, cursors, presence and joins do not extend retention.

4. **Limits on the anonymous paths.**
   - **Creation.** `express.json({ limit })` runs before anything else. There is a ceiling on concurrent Turnstile verifications (503 past it), a per-address creation window, a global hourly creation cap, and a global cap on live plans that refuses creation when reached.
   - **Hello and participants.** Retro's hello timeout plus unauthenticated-socket caps per address and globally. The hello frame has a maximum size and must be the first message. Participant rows per plan are capped.
   - **Client IP.** Apache must overwrite the client-IP header with `REMOTE_ADDR`, and the server trusts that header only from 127.0.0.1.
   - **Origin.** The WebSocket Origin is checked against a configured `PUBLIC_ORIGIN` list, never Host or a forwarded header, and a missing Origin is refused. Tests will cover missing, hostile and allowed Origins. Prod UAT exercises the real path through Apache.

5. **Facilitator role.**
   - Role is read from the database for every privileged command; a cached socket role is never trusted. The check is `participant.facilitator_gen == plan.facilitator_gen`.
   - Rotation increments the generation and stamps the requesting participant in the same transaction. SQLite serialises two simultaneous rotations: both run and the last one wins. Each requester gets the link its own transaction produced, so the first requester ends up demoted by the second, which is consistent.
   - Demoted sockets that are still connected get a `role` message, and their Facilitator controls are hidden.

6. **Saved boards are unwrapped on the client** by the existing `plan-io.js` rules: the file envelope `{app, plan, …}` and the localStorage `{savedAt, plan}` keep their separate rules. Only the inner plan is posted, and the server still runs `initialDoc`. Tests will cover both formats plus malformed and foreign saves.

7. **Stages 1 and 2 ship to production together.** Nothing is deployed until close and expiry exist. Before the cutover deletes the 12 rooms, each export is re-imported in dev to prove it restores. The privacy wording covers backups. The builder checks the box's actual backup retention and states it, rather than claiming deletion is immediate everywhere.

## Round 2/3 — ChatGPT: OBJECT

The revision resolves most of my concerns, but three details need correction before I can agree.

1. Facilitator rotation has contradictory authorization semantics. If each privileged command checks the current generation, a different participant whose rotation runs second has already been demoted and must be rejected; it cannot successfully rotate and demote the first requester. Put the authorization check, generation increment, secret update and requester stamp in one transaction. Define how multiple sockets sharing the same participant token behave, since they share one participant generation and cannot be demoted independently under this model.
2. Expiry closure must only proceed when the conditional delete actually succeeds. If an edit wins the cutoff race, the hub must clear the closing state and leave the room and sockets usable. Also specify that an expired plan cannot be revived by an edit arriving after the cutoff but before the sweep: check the cutoff atomically in the edit transaction, not only on admission and sweep.
3. A different reducer object does not necessarily mean a changed document. For example, public/js/store.js SET_PLAN_TITLE and EDIT_EPIC construct new objects even if the submitted values are unchanged. Compare the persisted document content, or define equivalent semantic change detection, and test repeated identical operations.

Plaintext team-secret storage is a defensible operational trade-off, but database read access would also grant an active join credential, not just access to existing plan content. The spec should state that consequence and protect database backups accordingly. I agree with the remaining revisions, including the deployment gate and saved-board extraction.

## Round 3/3 — Claude

I concede all four points. Corrections:

1. **Rotation is one transaction:** check the requester's generation equals the plan's, increment the plan's generation, update the hashed Facilitator secret, and stamp the requester. If the check fails, the request is refused. So when two Facilitators rotate at once, the first one wins and the second is refused as no longer a Facilitator. Sockets that share a participant token are the same participant (one device's tabs, or a recovered browser) and are promoted or demoted together. The role is per participant, not per socket. That is intended and the spec will say so.

2. **Expiry deletes conditionally:** `DELETE … WHERE id = ? AND last_edit_at <= cutoff`. Closing goes ahead only if the delete removed a row. If it removed nothing, the hub clears the closing flag and the room and its sockets carry on untouched. The commit transaction also refuses an edit when `last_edit_at <= cutoff` (now − 30 days) and treats the plan as closed. So a plan past its cutoff cannot be revived between the cutoff and the sweep: it is lazily closed through the same hub path. A Facilitator's explicit Close is unconditional.

3. **"Changed" means the serialized document differs** from the stored `plan_json`. The commit already serializes the document, so this is one string comparison. Tests will cover repeated identical `SET_PLAN_TITLE` and `EDIT_EPIC` ops, which must not move `last_edit_at`.

4. **Plaintext team secret:** the spec will state the consequence plainly. Read access to the database (or a backup of it) gives an active join credential for every live plan, and backups must be protected to the same standard as the live database.

## Round 3/3 — ChatGPT: AGREE

The corrections resolve my remaining objections. In particular, rotation now checks authority in the same transaction that changes it; expiry cannot be reversed by a late edit; and retention is based on persisted content rather than reducer object identity. The participant-level role and the security consequence of storing the team secret are explicit. The plan should include tests for those boundaries and for close, admission and edit races.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Keep Plan’s existing room and operation model, replacing Suite authentication with anonymous Turnstile-gated creation, fragment-based links and first-message WebSocket authentication. Store the team secret reversibly for Facilitator recovery, protect the database and backups as active credentials, and hash Facilitator and participant secrets. Enforce privileged actions using the current participant generation, with rotation performed atomically. Route close and expiry through the hub, enforce the idle cutoff on admission and commits, and extend retention only when serialized plan content changes. Preserve saved-board extraction rules, apply the export fixes, and deploy standalone access together with close and expiry after verifying the production exports.
