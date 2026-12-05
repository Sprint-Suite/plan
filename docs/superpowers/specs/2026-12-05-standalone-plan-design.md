# Standalone Sprint Plan — design

Date: 2026-12-05. Status: draft for David's approval. TagTeam design-final:
agreed (`docs/debates/2026-12-05-design-final-standalone-sprint-plan-decouple-from.md`).

## Intent

Take Sprint Plan out of the Sprint Suite and run it as a standalone app that
works like Sprint Poker and Sprint Retro. Anyone can start a plan from the
splash page with no account. The person who starts it is the **Facilitator**.
They share one link, and the team plans together live. Planning often runs over
several days, so a plan stays open until the Facilitator closes it.

**Done means:** a team can, with no account, create a plan from the splash page,
share it, co-edit it over several days, export it (including Copy for
Confluence) and close it. The app looks like the other apps, and nothing
Suite-shaped is left. Anything else is a new project.

## Goals

- A splash page in line with Poker and Retro creates a plan behind a Cloudflare
  Turnstile check.
- Every plan is a shared server plan. The browser-only solo mode is retired.
- The Facilitator, the team link and the Facilitator link work the same way
  as in Retro.
- Close plan: offer the exports, then delete the plan.
- Licence and Privacy pop-ups, reused from Poker.
- Visual overhaul from David's mockup, style guide and CSS.
- Clean cutover from the Suite.

## Non-goals

- Accounts, logins, companies, entitlements.
- Read-only or archived plans, and reopening a closed plan.
- Facilitator-only settings. The team edits everything (ruled 2026-12-05).
- Importing a file into a plan that already exists (see "Starting from a saved
  board").
- Migrating or exporting the existing production rooms (test data only).
- Jira CSV import (a separate brief).

## Anti-goals

- **Two ways in.** No Suite login left beside the new flow, because that
  leaves two boundaries to secure.
- **Weakening the co-editing core.** The rooms service, op model, limits and
  keepalive (PRs #45 to #49, reviewed) are kept, not rebuilt.
- **Secrets in server logs.** Share and Facilitator secrets must not travel in
  a URL query string. This also closes the open review Medium about the
  ~47-bit token in the query string ending up in apache logs.

## Approach (chosen)

| Approach | Trade-off | Verdict |
|---|---|---|
| **Keep Plan's rooms server; replace the Suite auth with Retro's creation and secrets pattern** | Smallest change; keeps the hardened co-editing | **Chosen** |
| Rebuild Plan on Retro's or Poker's codebase | Throws away the reviewed op model, limits and keepalive | Rejected |
| Add anonymous creation beside the Suite login | Two entry paths and two boundaries | Rejected |

## Decisions (David, 2026-12-05)

1. **Every plan is a shared plan.** The splash page is the only way in.
   localStorage solo mode, the resume prompt, Load demo and Clear plan go.
2. **Close = offer exports, then delete.** Exports are Markdown, HTML, CSV and
   **Copy for Confluence**. Copy for Confluence is also in the normal Export
   menu, so anyone can take a copy before the plan closes.
3. **Roles.** Everyone with the team link edits everything, settings included.
   Only the Facilitator can **close the plan**, **share the team link**,
   **issue a new share link** (invalidates the old team link) and **issue a new
   Facilitator link** (invalidates the old one and removes the role from every
   other device). The Facilitator gets a private **Facilitator link** at
   creation, to recover the role from another browser. Retro's board lock is
   not copied.
4. **Cutover is a clean break.** The Suite hub tile becomes a plain link to
   sprintplan.uk (a suite repo PR). The 12 production rooms are test data
   (never used by the public) and are dropped with no export. Solo plans move over by Download board, then starting a new plan
   from that file.
5. **"Disclaimer" means the Privacy pop-up** (assumed; David to correct if not).
6. **Two open review Mediums are fixed in this project:** CSV formula
   injection plus unescaped dates in the HTML export (`report.js`, stage 2),
   and a websocket Origin allow-list (stage 1). Other open Mediums go away with
   the Suite auth: verified-name spoofing, the stub-auth fallback, no socket
   revocation on session expiry, and the token in the query string.

### Calls made by Claude (check these)

- The splash page detects a plan saved in this browser (the old
  `sprintplan:board` localStorage key) and offers **Start from the plan saved in
  this browser**, so stage 1 strands nobody's solo plan.
- Import board leaves the board (it never worked in a room). Saved files are
  used at creation instead.

## Design

### Splash page (`/`)

- Fields: **plan name**, **your name**, an optional **start from a saved board
  file**, the Turnstile widget, and a **Create plan** button.
- Copy and layout follow Poker's splash page. The footer has Privacy and
  Licence, both as pop-ups (Poker's `licence-modal.js`, `licence-text.js` and
  `privacy-modal.js` pattern).
- On success: go to the board as Facilitator, and show a one-time panel with
  the **team link** (copy button) and the **Facilitator link** (copy button,
  with "keep this private; it lets you close the plan").

### Creation (server)

- `POST /api/plans`: schema-validated body, a per-address creation rate limit,
  and a server-side Turnstile check (`/api/config` serves the site key). This
  is Retro's `boardRoutes.js` / `turnstile.js` pattern.
- It creates a plan row holding the **team secret** stored reversibly
  (so a recovering Facilitator can be sent the current team link), the
  **Facilitator secret** hashed, and a hashed **participant token** for the
  creator. `last_edit_at` is set at creation.
- **Consequence of the reversible team secret:** read access to the database or
  a backup of it gives a working join link to every live plan. Backups are
  protected to the same standard as the live database.
- **Limits:** `express.json({ limit })` before anything else; a ceiling on
  concurrent Turnstile verifications (503 past it); a per-address creation
  window; a global hourly creation cap; a global cap on live plans.
- **Client address:** apache overwrites the client-IP header with
  `REMOTE_ADDR`, and the server trusts that header only from 127.0.0.1.
- An optional `plan` field seeds the plan from a saved board through the
  existing `initialDoc` path (migrate, `validatePlan`, doc size limit). The
  client unwraps it first with the existing `plan-io.js` rules: the file
  envelope `{app, plan, …}` and the localStorage `{savedAt, plan}` keep their
  own extraction rules. Only the inner plan is posted. Tests cover both formats
  and malformed or foreign saves.

### Starting from a saved board

The in-board **Import board** button does not work in a room today
(`LOAD_PLAN` is not a room op). Rather than add a whole-plan replace op, a
saved file is used **at creation** on the splash page. Import board leaves the
board. Download board stays, as the backup and carry-over format.

### Links and joining

- Secrets travel in the **URL fragment** (`/plan/<id>#<secret>`), which is
  never sent to the server or logged. This is Retro's `session.js` pattern.
- The socket authenticates with a **first message** (a hello carrying the plan
  id plus the team secret, Facilitator secret or participant token), not with
  upgrade query params. A hello timeout, a maximum hello frame size, and
  unauthenticated-socket caps per address and globally follow Retro's
  `lib/ws/limits.js`. The upgrade rate limit and pending ceiling stay.
  Participant rows per plan are capped.
- **Origin:** checked at upgrade against a configured `PUBLIC_ORIGIN` list,
  never Host or a forwarded header. A missing Origin is refused. Tests cover
  missing, hostile and allowed Origins, and prod UAT exercises the real path
  through apache.
- First visit on the team link: the existing name prompt (`room-gate.js`).
  Then the server issues a participant token, which the browser keeps per plan
  so a refresh or a return next day rejoins without asking again.
- Opening the Facilitator link makes that participant a Facilitator. Several
  devices may hold the role.
- **Only Facilitators' browsers keep the team secret** and see the Share button
  (as in Retro). Plain participants hold only their participant token.
- **New share link:** rotates the team secret, so the old link no longer
  admits newcomers. Already-joined participants keep their participant tokens.
  The new link goes to every connected Facilitator. An offline Facilitator
  gets the current team link in their next welcome message.
- **New Facilitator link:** rotates the Facilitator secret and demotes every
  other Facilitator (Retro's `facilitator_gen` idea). One transaction: check
  that the requester's generation equals the plan's, increment the plan's
  generation, replace the hashed secret, and stamp the requester. If the check
  fails, the request is refused, so of two simultaneous rotations the first
  wins and the second is refused. Demoted sockets still connected get a `role`
  message and lose the controls.
- **The role belongs to a participant, not a socket.** Sockets that share a
  participant token (tabs, or a recovered browser) are promoted and demoted
  together.
- **Every privileged command reads the role from the database** (participant
  generation == plan generation). A role cached on the socket is never
  trusted.

### On the board

- Removed: the Suite auth gate and boot overlay (`auth-gate.js`), `logout.js`,
  `suite-urls.js`, the Sprint Suite button, the Log out button, the suite
  heartbeat, Collaborate live (`collaborate.js`, since the plan is always
  live), Load demo, Clear plan, Import board, and localStorage
  persistence/resume (`resume-prompt.js`).
- Server: `auth.js`, `auth-seam.js`, the `@suite/auth-client` wiring, the
  `/auth/*` proxy routes, `company_id` and `mode` go.
- Facilitator controls (Close plan, Share, New share link, New Facilitator
  link) show only to
  Facilitators, and the **server enforces them**. Hiding the buttons is not
  the control.
- A TagTeam review of the whole app (stage 3) lists any other Suite-era
  leftovers before removal.

### Close and expiry

- **Close plan** (Facilitator): a dialog offers Markdown, HTML, CSV and Copy
  for Confluence, then a confirm. Every connected client sees a
  non-dismissable "This plan has been closed" with a link to the splash page.
  The participant tokens are deleted with the plan.
- **Closing always goes through the hub, never a bare row delete.**
  `hub.close(id, reason)` runs these steps in order:
  1. Mark the room closing, so admission refuses it.
  2. Delete the row in a transaction.
  3. Broadcast `closed`.
  4. Close the sockets.
  5. Evict the cache entry.

  `commitRoom` checks `changes === 1`. Zero changes means the plan is gone: the
  op is answered with `closed` and never acked as success.
- **Expiry:** a plan with **no edits for 30 days** is deleted. "Edit" means a
  commit whose serialized document differs from the stored `plan_json`. No-op
  commits (for example a repeated identical `SET_PLAN_TITLE` or `EDIT_EPIC`),
  cursors, presence and joins do not move `last_edit_at`.
- **Expiry is enforced in three places:** by the sweep, at admission, and in
  the commit transaction. A commit is refused when `last_edit_at` is at or
  before the cutoff, so a late edit cannot revive an expired plan.
- **The expiry delete is conditional:** `WHERE id = ? AND last_edit_at <=
  cutoff`. If it removes no row (an edit won the race), the hub clears the
  closing flag and the room carries on. A Facilitator's Close is
  unconditional.
- Tests cover: a join racing a close, an edit racing a close, an edit at the
  cutoff, and repeated identical ops.
- An opened link to a closed, expired or unknown plan shows the same "plan not
  found or closed" page. It must not reveal which of the three happened.

### Copy for Confluence

Port Retro's `model/confluence.js` approach: build from `reportModel` (so the
content matches the other exports), write `text/html` plus `text/plain` to the
clipboard, and fall back to a select-and-copy dialog. Every user value goes
through the HTML escaper.

### Export fixes

`report.js`: CSV cells beginning with `=`, `+`, `-`, `@`, tab or carriage return
are neutralised; every date in the HTML export goes through the HTML escaper.
Copy for Confluence inherits the same escaping.

### Privacy wording

Privacy page and pop-up text cover: plan contents, names and hashed secrets
stored on the server until the plan is closed or idle for 30 days;
Cloudflare Turnstile on creation; the browser keeping the plan link, your name
and your participant token. Before stage 5, check the box's actual backup
retention and state it, rather than claiming deletion is immediate everywhere.

### Visual overhaul

Built from David's mockup, style guide and CSS once he supplies them (stage
4). Stages 1 to 3 use the current styling. They don't polish anything stage 4
will replace.

## Constraints

- The shared standard applies (`/var/www/CodingStandards`), but it isn't
  wired in this repo (no `lint:standards`). The gate today is `npm test` plus
  `npm run typecheck`.
- `npm test` runs `drift`, which checks Plan's theme against
  `/var/www/suite/shared/theme`, and CI checks out `suite@main` to do it.
  Standalone, that coupling goes. Stage 4 replaces the theme, so the drift
  check and the suite checkout in CI are removed then (stages 1 to 3 leave
  them alone).
- **Where the weight is earned:** the anonymous input boundary. That is
  creation (Turnstile, rate limit, schema), the hello authentication, the
  Facilitator-only ops, and secret handling. Everything else gets ordinary
  care.
- Production: the IONOS box, `sprintplan-rooms.service` and the apache vhost.
  A Turnstile site key and secret need adding to the service env (a secret:
  generated into the env file on the box, never pasted as a placeholder).
- Each stage ends with a TagTeam stage review.

## Stages

1. **Standalone access:** the plans table, creation, Turnstile, secrets,
   hello auth with Origin allow-list, joining, Facilitator link, Share, New
   share link, New Facilitator link, removal of the Suite
   auth and the solo mode. Splash page with functional styling.
2. **Close, expiry, Copy for Confluence, export escaping fixes**, and the
   Privacy and Licence pop-ups. **Stages 1 and 2 ship to production together.**
   Nothing anonymous is deployed before close and expiry exist.
3. **TagTeam app review** and removal of the leftovers it finds.
4. **Visual overhaul** from David's assets.
5. **Cutover:** drop the old `rooms` table (12 test rooms, no export); deploy the Turnstile keys,
   suite PR to turn the tile into a link, prod UAT.

## Left to the builder

- Table and column names; the schema migration from the current `rooms` table
  (it is dropped at cutover, so no data carry-over is needed).
- Secret length and encoding (at least 128 bits, as in Retro's `newSecret`).
- Sweep interval.
- How the client stores participant tokens per plan.
- Exact copy text, apart from the closed-plan message's meaning.
