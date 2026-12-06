# End session (plan#57) — design

## Intent

PI Planning often runs over two days. At the end of day one the Facilitator
needs to send everyone away without deleting the board, then share a fresh
link on day two so people come back in.

Today that is impossible, and it is an access gap, not only a missing feature:

- **Close** deletes the plan.
- **New share link** rotates the team secret, but a joined participant's
  stored token readmits them on its own (`server/hello.js` `checkCredentials`
  / `admit`), and their open sockets are never cut.

So once someone has joined, the Facilitator cannot remove them.

## Goals

- One Facilitator-only action, **End session**, that in one step:
  1. removes every participant who is not a current Facilitator,
  2. rotates the team link, so the old link admits nobody,
  3. cuts every open socket belonging to a removed participant, telling it why.
- The board, every current Facilitator's access and the 30-day idle clock are
  untouched.
- A removed person rejoins with the new team link and is not asked for their
  name again (the name is stored separately from the token in the browser).

## Non-goals

- Pause/resume, where the board exists but nobody can enter. Rejected: it
  removes nobody and adds a state that every hello and op would have to check.
- Removing one named person from the Team panel. That could come later, on top
  of this.
- A record of who was removed.

## Anti-goals

- Any path where a removed person keeps editing: a socket left open, a stored
  token still accepted, or the old team link still admitting.
- Any Facilitator losing access because of End session.

## Decisions (David, 2026-12-06)

- **Every current Facilitator survives.** That means every participant who
  holds the plan's current Facilitator generation, not only the person who
  presses the button. To drop a co-facilitator, use **New Facilitator link**
  first (it already demotes everyone else) and then End session.
- **Removed participants' rows are deleted**, not marked revoked.
- **A removed person who was offline gets a client-side message, not a new
  server reason.** The server keeps answering every credential failure with
  `not_found`.

## Approaches

1. **Delete the non-Facilitator participant rows (chosen).** One transaction
   checks the issuer is a Facilitator, deletes every other non-Facilitator
   row for the plan, and writes a new team secret. Nothing in the plan
   document references participant ids, so the board is unaffected. Deleting
   also frees places under `maxParticipantsPerPlan` (200), so a multi-day event
   cannot fill the plan with dead rows. Cost: no history of who was removed;
   nothing reads one.
2. **Mark rows revoked.** Needs a schema v3 migration and a revoked check in
   `findParticipant`, `isFacilitator` and the participant count. Dead rows
   still count against the cap. Rejected: more code at the admission boundary
   for a history nobody reads.
3. **Pause/resume flag.** Rejected; see Non-goals.

## Design

### Server

- **`db.js`**: a new `endSession(db, { planId, participantId, teamSecret })`
  in one transaction, shaped like `rotateTeamSecret`. It returns null if the
  issuer is not a Facilitator. Otherwise it deletes the rows where
  `facilitator_gen` is null or differs from the plan's current generation,
  writes the new team secret, and returns the deleted participant ids.
- **`commands.js`**: a new `endSession` command, added to `NAMES`. It runs
  `endSession` in the DB, then, synchronously in the same tick:
  - **cut first, with no further DB reads.** Each member socket whose
    `participantId` is in the returned set is marked removed, sent
    `{ type: "ended" }`, and closed with 1000. Each socket is handled in its
    own try/catch and terminated if anything throws, as `room-hub.js`
    `shutdown` does. One bad socket cannot leave another open.
  - send `{ type: "teamLink", link }` to every other member socket. Each of
    those is a Facilitator, because it survived the delete.
  - reply `{ ok: true, link }` to the issuer. All removed sockets are marked
    and cut before any of these fallible notifications.
  - **Result semantics.** `{ ok: false, reason: "failed" }` means the
    transaction failed and nobody was removed. Once the transaction commits
    the server attempts an `ok: true` reply. Delivery can't be guaranteed if
    the issuer has disconnected, and a failed notification is logged
    without its content.
- **No admission race.** Admission (`admitHello` → `attach`) and command
  handling both run synchronously on Node's single thread, and better-sqlite3
  is synchronous. A hello is therefore handled either wholly before End
  session, in which case its socket is a member and gets cut, or wholly after,
  in which case its token is gone and its team secret is stale, so it is
  refused.
- **Frames from a closing socket.** After `ws.close()`, frames can still
  arrive until the close completes. They must not apply. `handleMessage`
  ignores any socket that is marked removed or is not `OPEN`, so a socket
  whose close threw is still shut out. Ops are not re-authorised
  per frame today, so this check is what closes the gap.
- Presence is rebroadcast by each socket's existing `close` handler.

### Client

- **`sync-client.js`**: an `ended` frame is handled like `closed`: the session
  ends and pending commands fail. It then calls a new `onEnded` callback
  instead of `onClosed`. The transport close that follows must not show the
  connection-lost modal; it doesn't today, because `end()` sets `ended` first.
- **Token clearing is compare-and-clear everywhere.** One `session.js` helper
  clears the stored token for a plan only if it still equals a given token.
  Two paths use it: `onEnded`, and the existing refusal path in
  `admitToPlan`, which clears unconditionally today. Another tab may have
  rejoined with a new link and saved a newer token while this one was waiting,
  and that newer token must survive. The token this tab joined with is the one
  it sent in its hello, or `welcome.participantToken` for a new member. It is
  carried through to `onEnded`.
- **Board**: on `onEnded`, compare-and-clear the token.
  Then show the
  existing closed overlay (`#closed-overlay`) with different text: *"The
  Facilitator has ended this session. Ask them for the new link to rejoin."*
  The "Start a new plan" button stays.
- **Offline when the session ended**: a removed person who reopens the plan
  later, with no secret in the URL, has their token refused (`not_found`).
  `admitToPlan` already clears it, so it must report whether a token existed
  before clearing. When the browser held a token for this plan
  and admission still ends in `not_found`, the not-found page reads: *"This
  plan has been closed, or the Facilitator ended your session. Ask them for a
  new link."* A browser with no stored token keeps the existing text.
- **Facilitator menu**: add **End session** between *New Facilitator link* and
  *Close plan*. It opens a confirm modal:
  - heading *End session*
  - message *"Everyone except Facilitators leaves the plan now. The board
    stays as it is. You'll get a new share link to send when you start
    again. Anyone with the Facilitator link can still get in: use New
    Facilitator link first if it has gone further than it should."*
  - confirm button *End session*
  On success, show the new link in the existing link dialog (`rotateAndShow`)
  with heading *Session ended*.

## Constraints

- The repo's gates are `npm test` and `npm run typecheck`. The code-quality
  standard is not wired here, but its thresholds still apply to new code:
  30-line functions, cyclomatic 10, 4 parameters, 400-line files.
- The command path must stay fail-closed. Any storage error answers
  `{ ok: false, reason: "failed" }` and removes nobody, because the
  transaction rolls back.
- Never log a command result; it carries links.

## Left to the builder

- Test layout. Extend `tests/facilitator-commands.test.js`,
  `tests/plans-db.test.js` and `tests/sync-client.test.js`, and add one
  integration test proving a removed participant's token and the old team
  link are both refused, and that their socket is closed while the
  Facilitator's stays open. Also cover: one participant with several tabs; the
  current Facilitator link still admitting while a stale one does not; frames
  sent by a removed socket while it is closing; and a failure injected after
  the commit (a socket whose send or close throws); and the two-tab
  interleaving, where one tab's refusal arrives after another tab saved a new
  token, checking that every other
  removed socket is still cut.
- Exact placement of the `OPEN` guard (top of `handleMessage` is the obvious
  place).
