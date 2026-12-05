# Stage 4: Sprint Plan visual redesign and cross-promotion

Date: 2026-12-05. Stage 4 of the standalone Sprint Plan project
(`2026-12-05-standalone-plan-design.md`).

## Intent

Sprint Plan has left the Suite and now stands beside Sprintpoker and Sprintretro
as a free, no-account app. It should look like their sibling. Today its splash is
a sparse early layout and its board still carries the older "instrument" look
(heartbeat banner, mono uppercase labels, grey buttons).

David also wants the three decoupled apps to promote each other: every splash
page links the other two. More apps will leave the Suite over time; only the
decoupled ones are promoted.

## Goals

1. Plan's splash uses the shared landing template that Poker and Retro use.
2. Plan's board chrome (top bar, title block, actions, settings, team list,
   footer) uses Retro's newer board-shell look.
3. A "More free tools" band on the splash pages of Plan, Poker and Retro, each
   linking the other two.

## Non-goals

- The sprint columns, story cards, D-badges, month rail, dependency connectors,
  backlog contents and the card layout rulings (points in a fixed column) are
  unchanged apart from surface tokens (border colour, radius, shadow).
- No behaviour change: no new ops, no server change, no change to what the
  splash form sends.
- No shared cross-repo landing stylesheet (see Approaches).
- Poker's in-room page and RAID/Signal are untouched.

## Anti-goals

- Promoting anything that needs an account. No Suite sign-up pitch in the band.
- A link to sprintplan.uk going live on Poker or Retro before Plan's stage-5
  cutover: until then sprintplan.uk redirects to the Suite login.

## Approaches

1. **Port Retro's CSS into Plan and recolour it (chosen).** Copy the `.lp-*`
   landing and `.sh-*` shell rules from `retrospective/public/css/board.css` into
   Plan, set the `--lp-*` tokens to Plan's violet, rebuild the splash and board
   chrome markup on those classes. Matches the way Poker and Retro already share
   the template (by copy). Cost: a third copy of the landing CSS.
2. **One shared landing stylesheet for all apps.** Removes duplication but pulls
   Poker and Retro restyling into a Plan stage. Rejected for now; a Suite-wide
   tidy-up if ever wanted.
3. **A fresh Plan look in the same spirit.** Rejected: matching means sharing
   their parts.

David chose scope option 1 (splash and board chrome, not cards) and approved the
mockups: `assets/2026-12-05-stage4-mock-splash.png` and
`assets/2026-12-05-stage4-mock-board.png` (next to this file). They are the visual
target. Their known rough edges (lower-case settings labels, green "+ Epic", mono
totals line, "Facilitator" under a Team name) are corrected by this spec. Promotion: David ruled "promote and link the 3 apps which have been
decoupled" (Poker, Retro, Plan).

## Design

### Tokens

`.ins.landing` and `.ins.shell` carry Retro's `--lp-*` token set with Plan's
values: accent `#5b4a9e`, accent-hover `#493b85`, deep `#272148`, body `#37334c`,
muted `#5f5a74`, wash `#ece8f8`, glow `#e5dff6`, border `#dedbe8`, input border
`#8b859e`, input bg `#f9f8fc`, canvas `#f9f9fb`, disabled primary `#9d93c4`.
The accent is Plan's existing plum hue (`oklch(0.5 0.1 290)`); epic palette and
the amber/red capacity semantics are unchanged.

Every text/background pair used must meet WCAG AA (4.5:1 body, 3:1 large text
and UI boundaries). The builder checks the pairs above and adjusts a value if
one fails.

### Splash (`public/index.html`)

Retro's landing structure, top to bottom:

- **Header:** `◆ Sprintplan` wordmark (◆ in accent), right-aligned
  "part of Sprint Suite" link to `https://sprintsuite.uk/` (as Retro has).
- **Hero, left:** pill eyebrow "Free sprint planning board"; h1 on two lines
  "Plan the quarter." / "Know what fits."; lede "Lay out epics and stories across
  sprints on one shared board. No sign-up, no install."; two facts with icons:
  "Share one link with your team", "Plans are deleted after 30 days without
  edits"; a decorative mini sprint board (three sprints, capacity bar per
  sprint with the middle one amber/over, story chips with epic-colour dots and
  points), `aria-hidden`, with the same drop-in animation as Retro's notes and
  honouring `prefers-reduced-motion`.
- **Hero, right:** "Start a plan" panel: Plan name, Your name, "Start from a saved
  board (optional)" file picker styled as a dashed zone (a real
  `<input type=file>` visually restyled, still keyboard-focusable and labelled,
  with a visible focus ring). Once a file is chosen the zone shows its file name
  and a "Remove" button that clears the input. The existing mutual exclusion
  with the saved-browser checkbox (choosing a file unticks it; ticking it
  clears the file) is kept and tested,
  the existing "Start from the plan saved in this browser" checkbox when shown,
  the Turnstile slot, primary "Create plan →" button, error line. All existing
  element ids stay. `splash-page.js` gains only the file-zone display: the
  shown file name and Remove button reflect every path that sets or clears the
  input (choosing a file, Remove, ticking the saved-browser checkbox).
- **How a Sprintplan board works:** three numbered cards:
  1. *Create a plan*: "Name the plan and set the start date, sprint length and
     velocity. Sprints appear on their own."
  2. *Share one link*: "Your team joins from the link and edits the same board
     live. No account, no install."
  3. *Plan what fits*: "Drag stories into sprints. Each sprint shows its load,
     and over-commitment is flagged straight away." 
- **What is a sprint plan?:** two paragraphs (what it is; free and private,
  30-day deletion, Facilitator can close, exports md/html/csv/Confluence).
- **More free tools** band (below).
- **Footer:** Turnstile notice; Privacy and License Terms links (existing modal
  hooks).

The "Your plan is ready" links dialog that appears after creation is restyled
with the same panel, field and button styles.

### Board (`public/board.html`)

- **Top bar:** `◆ Sprintplan` wordmark linking to `/`; right: connection status
  in Retro's `sh-status` style: grey dot "Connecting…" until the welcome
  arrives, then green dot "Live". A dropped connection keeps today's
  connection-lost modal; there is no reconnecting state.
- **Title block:** editable plan title h1 (same element, id, behaviour);
  under it "Deleted automatically if nobody edits it for 30 days". Right-aligned
  outline buttons: Export ▾, Share, Facilitator ▾, Download board. Share and
  Facilitator ▾ stay inside the Facilitator-only `#fac-controls` group, hidden
  for everyone else exactly as now. Menus keep their current markup and behaviour.
- **Removed:** the heartbeat banner (`.band`, `.waves`, `oscilloscope.js`), the
  "Delivery plan" eyebrow, the "What can the team realistically deliver…"
  subline, the LIVE · n here line, the left presence rail.
- **Settings:** the strip becomes a white rounded card; labels in sentence-case
  sans ("Starts", "Velocity", "Buffer", "Capacity"), inputs in the landing
  field style; capacity value in accent. The plan totals line beneath uses
  sans, not mono.
- **Workspace:** board on the left; right column holds a **Team** panel
  (Retro's `sh-team`: heading, "n online", one row per participant with their
  presence colour dot and name) above the existing backlog. Presence is one
  entry per socket with a server-minted id and no participant id or role, so
  there is no "(You)" marker. `renderPresence` keeps its bookkeeping
  (`presenceById` for cursor colour/name, `reconcileCursors` removing a
  leaver's cursor) independent of the panel DOM: it must not return early
  because a rail element is gone. There is and no Facilitator label (designer's call: either
  needs a server/wire change, which this visual stage does not make). Two tabs
  still show as two rows, as today.
- **Buttons:** "+ Epic", the not-found / closed overlay "Start a new plan" and
  any other primary button take the accent instead of the green.
- **Footer:** centred Privacy · License Terms, as Retro.
- Sprint cards and the backlog panel adopt the `--lp-border` colour, 16px radius
  and soft shadow only.

### Shared theme

Plan's `public/css/instrument-core.css` is replaced by the current shared copy
(Poker/Retro/RAID, which includes the licence-popup rules); the duplicate
licence-popup rules come out of `plan.css`. Styles in `plan.css` that only
served removed markup are deleted.

### More free tools band (all three repos)

Placed after the content sections, before the footer. Heading "More free tools
for your team"; one card per *other* decoupled app, each a single link:

| App | Card text | Link |
|---|---|---|
| Sprintpoker | Planning poker for story points. No sign-up. | `https://sprintpoker.uk/` |
| Sprintretro | A shared whiteboard for sprint retros. No sign-up. | `https://sprintretro.uk/` |
| Sprintplan | Plan a quarter of sprints together. No sign-up. | `https://sprintplan.uk/` |

Each card shows `◆` in that app's own accent (Poker green, Retro teal, Plan
violet), the name, the line, and an arrow. Ordinary same-tab links. Markup is a
`<section aria-labelledby>` with a list of links.

- **Plan:** band built in this stage (links to Poker and Retro).
- **Poker** (`scrumpoker`): the band replaces the "Want retros, RAID logs…
  Register interest in Sprint Suite" promo section. Separate PR in that repo.
- **Retro** (`retrospective`): band added. Separate PR in that repo.

The Poker and Retro PRs link to sprintplan.uk, so they merge and deploy only at
or after Plan's stage-5 cutover. Each repo's own tests and checks gate its PR.

## Constraints

- CSP (`deploy/sprintplan.uk.conf`) allows `style-src 'self' 'unsafe-inline'`
  and only Turnstile as a third-party script; no new third-party assets, fonts
  or scripts. Fonts are the ones already self-hosted.
- The splash and board keep every element id and data hook the JS and tests
  depend on; JS changes are limited to the presence/Team rendering, the status
  indicator, removing the oscilloscope, and the splash file-zone display.
- Responsive: the splash collapses to one column as Retro's does; the board's
  right column drops under the board below the current breakpoint.
- The code standard applies (thresholds in `/var/www/CodingStandards`); run
  `npm test` and `npm run typecheck`.

## Verification

- Existing tests pass; any test that pinned removed markup is updated to the new
  markup, not deleted without replacement.
- A two-client test: the second client's cursor carries the right name and
  colour, and disappears when that client leaves; the Team panel lists both
  then one.
- Splash file picker: file name shown, Remove clears it, keyboard focus
  visible, mutual exclusion with the saved-browser checkbox.
- Headless Playwright screenshots of splash and a seeded board, each at desktop
  and 390px wide, with the board's controls usable at 390px; plus the
  board's Connecting…, Live, connection-lost and not-found states, compared with the mockup PNGs and shown to David before the PR is
  opened; visibility asserts for the Team
  panel and the status indicator.
- Contrast check of the token pairs.

## Left to the builder

- Exact CSS organisation inside `plan.css` (sections, ordering).
- Breakpoint values, matching Retro's where they exist.
- Icon choice for the band arrows, reusing Retro's inline SVG style.
