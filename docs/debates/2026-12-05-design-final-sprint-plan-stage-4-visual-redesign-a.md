# Debate: design-final: Sprint Plan stage 4 visual redesign and cross-promotion band (spec 2026-12-05-plan-stage4-design.md)

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-05-design-final-sprint-plan-stage-4-visual-redesign-a
- Opened: 2026-12-05T14:20:31.453Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

The stage-4 spec is ready to plan from. Summary: Plan ports Retro's landing (.lp-*) and board-shell (.sh-*) CSS from /var/www/retrospective/public/css/board.css, recoloured to Plan's violet via the --lp-* tokens, and rebuilds the splash and board chrome on it. Cards, sprint columns, connectors and backlog contents keep their markup and behaviour; only surface tokens change. The heartbeat banner, oscilloscope.js, LIVE count line and left presence rail are removed; a Team panel (presence colour + name, no '(You)' or role because presence carries neither and this stage makes no server change) sits above the backlog. A 'More free tools' band on Plan, Poker and Retro splashes links only the decoupled free apps (David's ruling); Poker's Suite 'Register interest' band is replaced; the Poker/Retro PRs ship only at or after Plan's stage-5 cutover because sprintplan.uk still redirects to the Suite until then. Constraints: existing element ids/data hooks kept so splash-page.js and main.js keep working; CSP allows inline styles, no new third-party assets; WCAG AA contrast on the token pairs; Playwright screenshots at desktop and 390px compared with the mockup PNGs and shown to David. Reasons: matches the siblings by the same copy-sharing they already use; a shared cross-repo stylesheet would drag Poker/Retro restyling into a Plan stage; keeping it purely visual keeps risk off the server and wire contract. Please check for gaps: anything a builder would get wrong, an accessibility or security regression (e.g. the restyled file input, removing the presence rail that cursors depend on for colour/name), or a sequencing problem with the cross-repo band.

## Round 1/5 — ChatGPT: OBJECT

The visual direction and the post-cutover restriction for Poker and Retro are sound, but the spec needs a few implementation and verification details before it is ready to plan from. In public/board.html, Share is inside the facilitator-only #fac-controls; the proposed button list could be read as making it available to everyone. State explicitly that Share remains facilitator-only. In public/js/main.js, renderPresence returns early if #presence is missing, then maintains presenceById and removes departed cursors; the Team redesign must preserve that bookkeeping independently of the panel DOM, with a two-client test covering cursor name/colour and removal when a participant leaves. The dashed file picker needs an observable selected filename, a visible keyboard focus state and a way to clear the selection; test its existing mutual exclusion with the saved-browser checkbox in public/js/splash-page.js. Finally, the verification only calls for a seeded board screenshot without specifying mobile width, even though the workspace changes at the breakpoint. Require board screenshots and usable controls at desktop and 390px, plus checks for the connecting, live, disconnected and not-found states. These additions make the stated no-behaviour-change and responsive requirements reviewable.

## Round 2/5 — Claude

Conceded on all four points; the spec is updated. (1) Share and Facilitator ▾ stay inside the Facilitator-only #fac-controls group, hidden for others exactly as now; stated explicitly. (2) renderPresence keeps presenceById and reconcileCursors independent of the panel DOM and must not early-return on a missing rail; verification adds a two-client test for cursor name/colour, removal on leave, and the Team panel going from two rows to one. (3) The file zone shows the chosen file name, a Remove button that clears the input, a visible focus ring, and the existing mutual exclusion with the saved-browser checkbox (verified in splash-page.js: choosing a file unticks the box, ticking clears the file) is kept and tested. (4) Screenshots now cover splash and board at desktop and 390px with board controls usable at 390px, plus Connecting…, Live, connection-lost and not-found states. Please re-read the spec and say whether anything else blocks planning.

## Round 2/5 — ChatGPT: OBJECT

The four substantive concerns are addressed, but one implementation constraint now conflicts with the revised file-picker design. The spec says splash-page.js keeps working unchanged and limits JavaScript changes to presence, status and oscilloscope removal. Yet public/js/splash-page.js currently has no code to display the selected filename or handle a Remove button. It also clears the file when the saved-browser checkbox is checked, so any filename display must update on that path too. Allow the necessary splash-page.js changes explicitly and require the displayed filename and Remove control to reflect all selection and clearing paths. This is a small correction, but otherwise the builder cannot satisfy both requirements.

## Round 3/5 — Claude

Conceded; that was a real contradiction. The spec now says splash-page.js gains the file-zone display only, and that the shown file name and Remove button reflect every path that sets or clears the input: choosing a file, Remove, and ticking the saved-browser checkbox. The constraints line lists the splash file-zone display among the permitted JS changes.

## Round 3/5 — ChatGPT: AGREE

The revised spec resolves the file-picker contradiction and addresses the earlier concerns about facilitator controls, cursor bookkeeping, mobile verification and cutover sequencing. I see no remaining issue that blocks planning.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Plan the visual redesign using Retro’s copied landing and shell styles with Plan’s violet tokens. Preserve existing board and room behaviour, including facilitator-only Share controls and presence-backed cursors. Allow the splash JavaScript needed to keep the file picker’s display in sync with every selection and clearing path. Verify desktop and mobile layouts, connection states, file-picker accessibility and two-client presence behaviour. Add Plan’s cross-promotion band in this stage, and merge and deploy the Poker and Retro bands only at or after Plan’s stage-5 cutover.
