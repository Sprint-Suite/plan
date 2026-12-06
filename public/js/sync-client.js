// @ts-check
/**
 * The room store: the client side of a plan's websocket.
 *
 * createRoomStore provides the { getState, dispatch, subscribe } Store interface
 * (store.js) the view modules use. The model is
 * server-authoritative and pessimistic: a dispatch sends an op and waits; the
 * store changes only when the server broadcasts the applied op back.
 *
 * The socket opens with a hello; nothing else is sent until the server's
 * welcome. After a refusal, a `closed` or `ended` frame, or a dropped connection, the store
 * is inert and sends nothing more.
 *
 * @typedef {{
 *   send: (msg: any) => void,
 *   onMessage: (cb: (msg: any) => void) => void,
 *   onOpen: (cb: () => void) => void,
 *   onClose: (cb: () => void) => void,
 *   close: () => void,
 * }} Transport
 *
 * @typedef {{ ok: boolean, link?: string, reason?: string }} CommandResult
 *
 * @typedef {{
 *   onWelcome: (msg: { participantId: string, isFacilitator: boolean, participantToken?: string, teamLink?: string }) => void,
 *   onRefused: (reason: string) => void,
 *   onClosed: () => void,
 *   onEnded: () => void,
 *   onRole: (isFacilitator: boolean) => void,
 *   onTeamLink: (link: string) => void,
 *   onCommandResult: (msg: any) => void,
 *   onNack: (reason: string) => void,
 *   onPresence: (participants: any[]) => void,
 *   onCursor: (msg: { id: string, x?: number, y?: number, gone?: boolean }) => void,
 *   onDisconnect: () => void,
 * }} Callbacks
 */

import { reduce, createInitialState } from "./store.js";
import { newId } from "./ids.js";

const noop = () => {};
const FAILED = Object.freeze({ ok: false, reason: "failed" });
const STORY_FIELDS = ["title", "summary", "points", "epicId"];

/** @param {Partial<Callbacks>} given @returns {Callbacks} */
function withDefaults(given) {
  /** @type {any} */
  const cb = {};
  for (const k of ["onWelcome", "onRefused", "onClosed", "onEnded", "onRole", "onTeamLink", "onCommandResult", "onNack", "onPresence", "onCursor", "onDisconnect"]) {
    cb[k] = /** @type {any} */ (given)[k] ?? noop;
  }
  return cb;
}

/**
 * EDIT_STORY goes as a field delta (only the fields that differ from this
 * client's view), so concurrent edits to different fields merge server-side.
 * @param {any} state @param {{ type: string, payload?: any }} action
 */
function opPayload(state, action) {
  const cur = action.type === "EDIT_STORY" ? state.stories?.[action.payload?.id] : null;
  if (!cur) return action.payload;
  const p = action.payload;
  const delta = /** @type {any} */ ({ id: p.id });
  for (const f of STORY_FIELDS) if (p[f] !== cur[f]) delta[f] = p[f];
  return delta;
}

/** Settle every outstanding command as failed. @param {Map<string, (r: CommandResult) => void>} pending */
function failPending(pending) {
  for (const resolve of pending.values()) resolve(FAILED);
  pending.clear();
}

/**
 * The inbound frame handlers. `s` is the store's mutable session.
 * @param {any} s @param {Callbacks} cb
 * @returns {Record<string, (msg: any) => void>}
 */
function messageHandlers(s, cb) {
  const end = () => { s.live = false; s.ended = true; failPending(s.pending); };
  return {
    welcome: (msg) => { s.live = !s.ended; cb.onWelcome(msg); },
    refused: (msg) => { end(); cb.onRefused(msg.reason); },
    closed: () => { end(); s.closed = true; cb.onClosed(); },
    ended: () => { end(); cb.onEnded(); },
    state: (msg) => { s.state = msg.doc; s.version = msg.version; s.notify(); },
    op: (msg) => { s.state = reduce(s.state, msg.op); s.version = msg.version; s.notify(); },
    nack: (msg) => cb.onNack(msg.reason),
    presence: (msg) => cb.onPresence(msg.participants),
    cursor: (msg) => cb.onCursor(msg),
    role: (msg) => {
      cb.onRole(msg.isFacilitator === true);
      if (msg.isFacilitator === true && typeof msg.teamLink === "string") cb.onTeamLink(msg.teamLink);
    },
    teamLink: (msg) => cb.onTeamLink(msg.link),
    commandResult: (msg) => {
      const { type: _t, reqId, ...result } = msg;
      s.pending.get(reqId)?.(result);
      s.pending.delete(reqId);
      cb.onCommandResult(msg);
    },
  };
}

/** @param {any} s @param {Callbacks} cb */
function onTransportClose(s, cb) {
  const wasEnded = s.ended;
  s.live = false;
  s.ended = true;
  failPending(s.pending);
  if (!wasEnded) cb.onDisconnect();
}

/**
 * @param {{ transport: Transport, hello: object } & Partial<Callbacks>} opts
 */
export function createRoomStore({ transport, hello, ...callbacks }) {
  const cb = withDefaults(callbacks);
  // Placeholder until the server's authoritative 'state' frame arrives.
  const s = { state: createInitialState("2026-01-01"), version: 0, live: false, ended: false, closed: false,
    /** @type {Map<string, (r: CommandResult) => void>} */ pending: new Map(),
    /** @type {Set<(state: any) => void>} */ subscribers: new Set(), notify: noop };
  s.notify = () => { for (const fn of s.subscribers) fn(s.state); };
  const handlers = messageHandlers(s, cb);
  transport.onOpen(() => transport.send(hello));
  transport.onClose(() => onTransportClose(s, cb));
  transport.onMessage((msg) => { if (msg && Object.hasOwn(handlers, msg.type)) handlers[msg.type](msg); });
  const send = (/** @type {any} */ msg) => { if (s.live) transport.send(msg); };
  return {
    getState: () => s.state,
    /** Pessimistic: emit the op and wait for the broadcast. @param {{ type: string, payload?: any }} action */
    dispatch: (action) => send({ type: "op", opId: newId("op"), op: { type: action.type, payload: opPayload(s.state, action) }, baseVersion: s.version }),
    /** A pointer position in board fractions; relayed, never part of the plan. @param {number} x @param {number} y */
    sendCursor: (x, y) => send({ type: "cursor", x, y }),
    clearCursor: () => send({ type: "cursor", gone: true }),
    /** @param {(state: any) => void} fn */
    subscribe: (fn) => { s.subscribers.add(fn); return () => s.subscribers.delete(fn); },
    isClosed: () => s.closed,
    /** A Facilitator command, settled by its matching commandResult. @param {string} name @returns {Promise<CommandResult>} */
    command: (name) => sendCommand(s, send, name),
    close: () => transport.close(),
  };
}

/** @param {any} s @param {(msg: any) => void} send @param {string} name @returns {Promise<CommandResult>} */
function sendCommand(s, send, name) {
  if (!s.live) return Promise.resolve(FAILED);
  const reqId = newId("req");
  return new Promise((resolve) => {
    s.pending.set(reqId, resolve);
    send({ type: "command", reqId, name });
  });
}

/**
 * Browser WebSocket transport; frames are JSON text. A frame that does not
 * parse is dropped.
 * @param {string} url
 * @returns {Transport}
 */
export function wsTransport(url) {
  const ws = new WebSocket(url);
  return {
    send: (msg) => ws.send(JSON.stringify(msg)),
    onMessage: (cb) => ws.addEventListener("message", (e) => {
      let msg;
      try { msg = JSON.parse(/** @type {MessageEvent} */ (e).data); } catch { return; }
      cb(msg);
    }),
    onOpen: (cb) => ws.addEventListener("open", cb),
    onClose: (cb) => ws.addEventListener("close", cb),
    close: () => ws.close(),
  };
}
