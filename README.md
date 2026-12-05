# sprintplan.uk

A lightweight whiteboard that shows what your team can realistically deliver in the next 1-3 months, sprint by sprint, against your backlog.

## What it does

- Set your plan duration (1-3 months), sprint length (1-4 weeks), team velocity, and a buffer %
- Build a backlog of epics and story cards with points
- Drag stories into sprint containers and watch capacity update live
- Over-committed sprints are flagged instantly (amber within 10% over, red beyond), never blocked
- Export a plan summary as markdown, printable HTML, or CSV, including an over-commitment section so the risk is on the record
- Create a plan from the splash page (Turnstile-checked, no account) and share the board link with your team. The plan lives on the server at /plan/<id>.

## What it deliberately is not

No chat or video (Teams owns that). No Jira sync in v1 (import is on the roadmap). Not a SAFe ceremony suite. It is a planning visualisation, with a delivery manager's opinion baked in: it will not stop you over-committing, but it will not let it hide either.

## Status

**Standalone.** Anonymous creation from the splash page, a shared board at `/plan/<id>`, live editing over a websocket. See [docs/sprintplan-mvp-spec.md](docs/sprintplan-mvp-spec.md) for the original scope and `docs/superpowers/specs/2026-12-05-standalone-plan-design.md` for the standalone design.

## Run and deploy

apache serves `public/` and proxies `/api/` and the websocket to the node service (`deploy/`). The service reads:

| Variable | Notes |
|---|---|
| `PUBLIC_ORIGIN` | required; comma list of allowed origins |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | required (secrets live in the systemd `EnvironmentFile`) |
| `TURNSTILE_EXPECTED_HOSTNAME` | default `sprintplan.uk` |
| `PORT`, `ROOMS_DB` | default 3014 and `data/rooms.db` |
| `NODE_ENV` | `production` in the unit |

Local development: `NODE_ENV=development TURNSTILE_TEST_BYPASS=1 PUBLIC_ORIGIN=http://localhost:3014 SERVE_STATIC=1 npm run rooms`. The bypass is refused for any other `NODE_ENV`. Never paste secrets into a command; generate or read them into a shell variable.

## AI-Directed Engineering

This project doubles as an AI-Directed Engineering case study: the product is built by AI engineering capacity under explicit human direction, governance, and review.

- [Rules of engagement](docs/aide-rules-of-engagement.md): how the human/AI responsibility split works
- [Build log](docs/build-log.md): the honest session-by-session record, including friction and failures

## Licence

The source code is [AGPL-3.0](LICENSE). Read it, learn from it, fork it. If you deploy a modified version as a service, the AGPL requires you to share your changes.

The hosted service at sprintplan.uk is used under the Sprint Suite Free Use Licence shown in the app. Those terms cover use of the hosted service only; they do not restrict your rights to this source code under the AGPL.
