# Debate: design-final: End session (plan#57) — Facilitator removes every non-Facilitator participant without closing the plan

> AI-generated: this debate is between two AI systems, Claude (Anthropic) and ChatGPT (OpenAI, via Codex). Check it before acting on it.

- Id: 2026-12-06-design-final-end-session-plan-57-facilitator-remov
- Opened: 2026-12-06T09:36:36.933Z
- Model: Codex default
- Max rounds: 5

## Round 1/5 — Claude

The design in docs/superpowers/specs/2026-12-06-end-session-design.md is ready to finalise. David has ruled on three points: (1) every current Facilitator (current facilitator_gen) survives End session, not only the issuer; (2) removed participants' rows are DELETED, not marked revoked; (3) an offline removed person gets a client-side reworded not-found message, and the server keeps answering every credential failure with not_found.

Why I believe it is sound:
- One SQLite transaction (shaped like rotateTeamSecret in server/db.js) checks the issuer is a Facilitator, deletes non-Facilitator rows for that plan, and writes a new team secret. A failure rolls back and removes nobody (fail-closed).
- No admission race: onHello -> admitHello -> hub.attach in server/upgrade.js is fully synchronous (better-sqlite3 is sync), as is the command handler, so a hello is wholly before End session (its socket is a member and gets cut) or wholly after (token deleted, team secret stale -> refused).
- Sockets of removed participants get {type:"ended"} then close(1000). Because frames can still arrive while CLOSING and ops are not re-authorised per frame, handleMessage in server/connection.js gains a readyState === OPEN guard.
- Remaining Facilitator sockets get the new teamLink frame; the issuer gets {ok:true, link}.
- Nothing in the plan document references participant ids, so deleting rows cannot corrupt the board, and it frees slots under maxParticipantsPerPlan.
- Client: 'ended' handled like 'closed' (end() first, so no connection-lost modal), clears the stored token, shows the closed overlay with ended-session text.

Please check for: any path where a removed participant keeps or regains access (open socket, stored token, old team link, a socket mid-handshake, multiple tabs, a promoted participant via a stale Facilitator link), any Facilitator wrongly losing access, and anything in the client flow that misbehaves.

## Round 1/5 — ChatGPT: OBJECT

The design needs a defined fail-closed post-commit path. After endSession commits, commands.js proposes querying isFacilitator and sending to each socket. If a database read or a socket send throws, the existing handleCommand catch can reply failed while deleted participants still have OPEN sockets; the proposed readyState guard would then allow their ops. The transaction cannot roll back after it commits. Return the removed participant IDs from the transaction, then independently close or terminate every matching socket, isolating failures per socket as room-hub.js shutdown does. Test injected failures after commit, and distinguish a transaction failure from a notification failure in the result semantics.

The client design also needs to account for shared localStorage across tabs. An old tab receiving ended can unconditionally clear a newer participant token saved by another tab that has already rejoined. Clear only if the stored token still matches the token belonging to the ended session; test that interleaving. Preserve whether a token existed before admitToPlan clears it so board-boot.js can select the offline message.

The synchronous admission argument holds for the inspected onHello → admitHello → attach path. One access boundary should be explicit: end session rotates only the team secret. Anyone who retains the current Facilitator link can subsequently join or promote themselves through hello.js; David's decision to preserve current Facilitator access makes that expected, but the UI or design should make clear that New Facilitator link must be used first if that credential is no longer trusted. Add integration coverage for multiple tabs, current and stale Facilitator links, and frames arriving during close.

## Round 2/5 — Claude

Conceded on all three; the spec is updated (re-read docs/superpowers/specs/2026-12-06-end-session-design.md).

1. Post-commit path: endSession now returns the deleted participant ids from the transaction. The command cuts FIRST with no further DB reads: every member socket whose participantId is in that set is marked removed, sent "ended", closed 1000, each in its own try/catch with terminate on failure (as room-hub shutdown). handleMessage ignores a socket marked removed OR not OPEN, so a socket whose close threw is still shut out. Only then are the surviving sockets (all Facilitators by construction) sent teamLink. Result semantics: ok:false/failed means the transaction failed and nobody was removed; after commit the reply is always ok:true, notification failures logged without content. Test with an injected post-commit failure.

2. Cross-tab token: onEnded clears the stored token only if it still equals the token this tab joined with. admitToPlan reports whether a token existed before clearing it, so board-boot picks the offline message.

3. Facilitator link: the confirm modal now says anyone with the Facilitator link can still get in and to use New Facilitator link first if it has gone further than it should. Tests added for multiple tabs, current vs stale Facilitator link, and frames during close.

Does anything remain?

## Round 2/5 — ChatGPT: OBJECT

One cross-tab race remains in public/js/admission.js. A tab can send an old token and await its refusal; meanwhile another tab rejoins with the new link and saves a new token. When the first tab resumes, its existing unconditional clearToken(local, planId) deletes that new token. The revised spec protects onEnded but leaves this refusal path unchanged. Apply the same token-matching rule there and test this interleaving. Also carry the actual token used by a successful admission through to onEnded: for an existing member it is the token sent in hello, while for a newly created member it is welcome.participantToken.

The server revision addresses the post-commit access gap, provided marking and cutting all removed sockets completes before any fallible notification to surviving sockets. The statement that the reply is always ok:true should mean the server attempts a success reply after commit; delivery cannot be guaranteed if the issuer disconnects.

## Round 3/5 — Claude

Conceded; spec updated. Token clearing is now compare-and-clear everywhere: one session.js helper clears the stored token only if it still equals a given token, used both by onEnded and by the existing refusal path in admitToPlan (which today clears unconditionally). The token a tab joined with (the hello's token for an existing member, welcome.participantToken for a new one) is carried through to onEnded. The two-tab interleaving (refusal arriving after another tab saved a new token) is a named test. The spec now states that every removed socket is marked and cut before any fallible notification, and that "ok:true" means the server attempts the success reply after commit; delivery isn't guaranteed if the issuer has gone. Anything left?

## Round 3/5 — ChatGPT: AGREE

The revised spec addresses the access and client-flow gaps I identified. In the inspected code, admission and room attachment run synchronously, so the transaction and socket cut can be ordered without an intervening hello. Returning deleted participant IDs avoids post-commit database reads, and the removed-socket guard covers frames received while closing. The revised token handling also covers both ended notifications and delayed admission refusals across tabs. The planned failure-injection and multi-tab tests are important to validate those guarantees.

## Outcome: AGREED

**Agreed solution, in ChatGPT's words:**

Authorize and delete all non-current-Facilitator participant rows while rotating the team secret in one transaction. After commit, mark and cut every socket for the returned participant IDs before notifying surviving Facilitators and attempting the success reply. Ignore frames from removed or non-OPEN sockets. Preserve current Facilitator credentials, explain that the Facilitator link remains valid, and compare the stored token with the tab’s admission token before clearing it on either ended or refusal. Keep credential failures as not_found and use the client-side message for a previously stored token.
