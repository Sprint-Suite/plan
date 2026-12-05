// @ts-check
/**
 * The board page: join the plan named by the URL (board-boot.js), then wire
 * the settings strip, panels, cursors and exports to the room store, and
 * render on every state notification. The view never mutates state; it only
 * dispatches named actions.
 */

import { showConnectionLost } from "./room-gate.js";
import { bootPlan } from "./board-boot.js";
import { toBoardFraction, fromBoardFraction, reconcileCursors } from "./cursors.js";
import {
  setStartDate,
  setDurationMonths,
  setSprintWeeks,
  setVelocity,
  setBufferPct,
  setPlanTitle,
  moveStory,
  setStoryStretch,
} from "./actions.js";
import { downloadBoard, exportReport } from "./downloads.js";
import { wireFacilitator, showClosed } from "./facilitator.js";
import { render } from "./render.js";
import { toggleCollapsed } from "./backlog.js";
import { openCardEditor } from "./card-editor.js";
import { openEpicEditor } from "./epic-editor.js";
import { setupDrag, isDragging } from "./drag.js";
import { dismissBanner, clearDismissedBanners } from "./banner.js";
import { singleLineTitle, parseVelocity, isISODate } from "./validate.js";

/** Translate a server nack reason into a user-facing toast line. */
function roomNackMessage(/** @type {string} */ reason) {
  if (reason.includes("not allowed")) return "That action isn't available on a shared plan.";
  if (reason.includes("stale")) return "Someone else edited that first — showing the latest.";
  return `Change not applied: ${reason}`;
}

/**
 * The latest presence snapshot keyed by presence id: the colour and name a
 * remote cursor reads, so cursor frames carry only an id and a position.
 * @type {Map<string, { name: string, colour: string }>}
 */
const presenceById = new Map();

/** @param {{ name: string, colour?: string }} p */
function presenceChip(p) {
  const chip = document.createElement("span");
  chip.className = "presence-chip";
  const initial = document.createElement("span");
  initial.className = "presence-initial";
  initial.textContent = (p.name || "?").trim().charAt(0).toUpperCase() || "?";
  // The badge shares the participant's cursor colour.
  if (p.colour) initial.style.background = p.colour;
  const name = document.createElement("span");
  name.className = "presence-name";
  name.textContent = p.name;
  chip.append(initial, name);
  return chip;
}

/** Render the presence rail and the LIVE count. */
function renderPresence(/** @type {Array<{ id: string, name: string, colour?: string }>} */ participants) {
  const host = document.getElementById("presence");
  if (!host) return;
  presenceById.clear();
  for (const p of participants) if (p.colour) presenceById.set(p.id, { name: p.name, colour: p.colour });
  host.replaceChildren(...participants.map(presenceChip));
  host.hidden = participants.length === 0;
  const count = document.getElementById("room-live-count");
  if (count) count.textContent = String(participants.length);
  // A leaver sends no cursor `gone`, so drop cursors whose participant has left.
  for (const id of reconcileCursors([...drawnCursors.keys()], participants.map((p) => p.id))) {
    removeCursor(id);
  }
}

// --- The live-cursor overlay ------------------------------------------------
// render() rebuilds #board every paint, so cursors live in their own fixed
// overlay that render() never touches. pointer-events:none (CSS) means it can
// never become a drop target or swallow a board click.

/** @type {Map<string, { el: HTMLElement, arrow: SVGElement, label: HTMLElement }>} */
const drawnCursors = new Map();

/** The board's current viewport box + full content size — the metrics both the
 * sender (pointer -> fraction) and the receiver (fraction -> point) read from
 * THEIR OWN board. left/top come from getBoundingClientRect (already scroll-
 * adjusted, so NO window-scroll term is added — that would double-count). */
function boardMetrics(/** @type {HTMLElement} */ board) {
  const r = board.getBoundingClientRect();
  return { left: r.left, top: r.top, width: board.scrollWidth, height: board.scrollHeight };
}

/** Create (once) or update a remote participant's cursor at viewport point (x,y). */
function upsertCursor(/** @type {string} */ id, /** @type {string} */ colour, /** @type {string} */ name, /** @type {number} */ x, /** @type {number} */ y) {
  const layer = document.getElementById("cursor-layer");
  if (!layer) return;
  let c = drawnCursors.get(id);
  if (!c) {
    const el = document.createElement("div");
    el.className = "cursor";
    const arrow = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    arrow.setAttribute("class", "cursor-arrow");
    arrow.setAttribute("viewBox", "0 0 14 18");
    arrow.setAttribute("width", "14");
    arrow.setAttribute("height", "18");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M0 0 L0 15 L4 11 L7 17 L10 16 L7 10 L13 10 Z");
    arrow.append(path);
    const label = document.createElement("span");
    label.className = "cursor-label";
    el.append(arrow, label);
    layer.append(el);
    c = { el, arrow, label };
    drawnCursors.set(id, c);
  }
  /** @type {any} */ (c.arrow).style.fill = colour;
  c.label.style.background = colour;
  c.label.textContent = name; // name only; the rail owns the (guest) marker
  c.el.style.transform = `translate(${x}px, ${y}px)`;
}

/** Remove a drawn cursor (on `gone` or a disconnect reconcile). */
function removeCursor(/** @type {string} */ id) {
  const c = drawnCursors.get(id);
  if (!c) return;
  c.el.remove();
  drawnCursors.delete(id);
}

/** Apply one cursor frame. Colour and name come from the latest presence snapshot. */
function handleCursor(/** @type {HTMLElement} */ board, /** @type {{ id: string, x?: number, y?: number, gone?: boolean }} */ msg) {
  if (msg.gone) { removeCursor(msg.id); return; }
  if (typeof msg.x !== "number" || typeof msg.y !== "number") return;
  const meta = presenceById.get(msg.id);
  if (!meta) return; // no colour/name yet (presence not seen) — skip until it is
  const pt = fromBoardFraction({ x: msg.x, y: msg.y }, boardMetrics(board));
  upsertCursor(msg.id, meta.colour, meta.name, pt.x, pt.y);
}

/** A trailing throttle: caps calls to one per `ms` but always delivers the LAST
 * arguments (so the final pointer position is never dropped). `.cancel()` clears a
 * pending trailing call — used on pointerleave so no stale position lands after a
 * `gone`. */
function throttle(/** @type {(...a: any[]) => void} */ fn, /** @type {number} */ ms) {
  let last = 0;
  /** @type {ReturnType<typeof setTimeout> | null} */ let timer = null;
  /** @type {any[]} */ let lastArgs = [];
  const run = () => { last = performance.now(); timer = null; fn(...lastArgs); };
  const wrapped = (/** @type {any[]} */ ...args) => {
    lastArgs = args;
    const wait = ms - (performance.now() - last);
    if (wait <= 0) { if (timer) { clearTimeout(timer); } run(); }
    else if (!timer) { timer = setTimeout(run, wait); }
  };
  wrapped.cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
  return wrapped;
}

const toastEl = document.getElementById("toast");
/** @type {ReturnType<typeof setTimeout> | undefined} */
let toastTimer;
/** Show a transient, non-blocking message. */
function flash(/** @type {string} */ text) {
  if (!toastEl) return;
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 4000);
}

/** @type {ReturnType<typeof wireFacilitator> | null} */
let facilitatorRef = null;

// --- Join -------------------------------------------------------------------
// Without a board (not found, refused, connection lost) the module stops here:
// the awaited promise never settles.
const session = (await bootPlan({
  onNack: (reason) => flash(roomNackMessage(reason)),
  onPresence: renderPresence,
  onCursor: (msg) => handleCursor(/** @type {HTMLElement} */ (document.getElementById("board")), msg),
  onDisconnect: showConnectionLost,
  onClosed: showClosed,
  onRole: (isFacilitator) => facilitatorRef?.setRole(isFacilitator),
  onTeamLink: (link) => facilitatorRef?.setTeamLink(link),
})) ?? (await /** @type {Promise<never>} */ (new Promise(() => {})));
const store = session.store;

// render() rebuilds the board and backlog, so dragula is rewired after each paint.
// The first paint shows a placeholder until the server's state frame arrives.
function paint(/** @type {import("./store.js").PlanState} */ state) {
  render(state);
  setupDrag(store);
}
store.subscribe(paint);
paint(store.getState());

// --- Wire the settings strip ------------------------------------------------

/** @param {string} id @param {string} evt @param {(value: string) => void} handler */
function on(id, evt, handler) {
  const el = document.getElementById(id);
  if (el) el.addEventListener(evt, () => handler(/** @type {HTMLInputElement} */ (el).value));
}

// Settings changes are the only paths that regenerate the board, so they clear
// the dismissed-banner set first: every still-over banner re-arms, and a
// re-grown sprint cannot inherit an old dismissal.
/** @param {{ type: string, payload?: any }} action */
function dispatchSettings(action) {
  clearDismissedBanners();
  store.dispatch(action);
}

on("ss-start", "change", (v) => isISODate(v) && dispatchSettings(setStartDate(v)));
on("ss-duration", "change", (v) => dispatchSettings(setDurationMonths(Number(v))));
on("ss-sprint-weeks", "change", (v) => dispatchSettings(setSprintWeeks(Number(v))));
on("ss-velocity", "change", (v) => {
  const n = parseVelocity(v);
  if (n !== null) dispatchSettings(setVelocity(n));
});
on("ss-buffer", "change", (v) => {
  const n = Math.min(99, Math.max(0, Math.round(Number(v))));
  if (Number.isFinite(n)) dispatchSettings(setBufferPct(n));
});

// Backlog panel: one delegated listener; rendered nodes carry data-act.
const backlogEl = document.getElementById("backlog");
backlogEl?.addEventListener("click", (e) => {
  if (isDragging()) return; // swallow the click that trails a drag
  const target = e.target instanceof Element ? e.target.closest("[data-act]") : null;
  if (!(target instanceof HTMLElement)) return;
  switch (target.dataset.act) {
    case "add-epic":
      openEpicEditor(store, null);
      break;
    case "edit-epic":
      openEpicEditor(store, target.dataset.epic ?? null);
      break;
    case "add-story":
      openCardEditor(store, { epicId: target.dataset.epic ?? null });
      break;
    case "edit-story":
      openCardEditor(store, { storyId: target.dataset.story });
      break;
    case "toggle-epic":
      if (target.dataset.epic) {
        toggleCollapsed(target.dataset.epic);
        paint(store.getState()); // collapse is view state; re-render + re-wire drag
      }
      break;
  }
});

// Board: one delegated listener. Placed cards open the card editor; the honesty
// banner's × dismisses that sprint's banner for the session. A click that trails
// a drag is swallowed. The dismiss button is a sibling of the sprint body (not
// inside a placed card), so it can never match the edit-story branch.
const boardEl = document.getElementById("board");
boardEl?.addEventListener("click", (e) => {
  if (isDragging()) return;
  const target = e.target instanceof Element ? e.target.closest("[data-act]") : null;
  if (!(target instanceof HTMLElement)) return;
  switch (target.dataset.act) {
    case "edit-story":
      if (target.dataset.story) openCardEditor(store, { storyId: target.dataset.story });
      break;
    case "dismiss-banner":
      dismissBanner(Number(target.dataset.sprintIndex));
      paint(store.getState()); // dismiss is view state; re-render + re-wire drag
      break;
    case "return-to-backlog":
      // beforeId null appends to the backlog end. A manual return fires no toast.
      if (target.dataset.story) {
        store.dispatch(moveStory({ storyId: target.dataset.story, target: { kind: "backlog" }, beforeId: null }));
      }
      break;
    case "toggle-stretch":
      // An explicit boolean from the latest state, so concurrent flips resolve cleanly.
      if (target.dataset.story) {
        const cur = store.getState().stories[target.dataset.story]?.stretch ?? false;
        store.dispatch(setStoryStretch({ id: target.dataset.story, stretch: !cur }));
      }
      break;
  }
});

// Plan title: editable h1 in the band. A single-line field: Enter
// commits (blur) rather than inserting a newline, and a multi-line paste is
// flattened to one line. Commit on blur, normalised via singleLineTitle.
const titleEl = document.getElementById("plan-title");
if (titleEl) {
  titleEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      titleEl.blur();
    }
  });
  titleEl.addEventListener("paste", (e) => {
    e.preventDefault();
    const text = singleLineTitle(e.clipboardData?.getData("text") ?? "");
    document.execCommand("insertText", false, text);
  });
  titleEl.addEventListener("blur", () => {
    store.dispatch(setPlanTitle(singleLineTitle(titleEl.textContent ?? "")));
  });
}

// --- Returned-to-backlog toast ----------------------------------------------
store.subscribe((state) => {
  const n = state.lastReturnedStoryIds.length;
  if (n === 0) return;
  flash(`${n} ${n === 1 ? "story" : "stories"} returned to backlog`);
});

// --- Downloads --------------------------------------------------------------
document.getElementById("tb-export")?.addEventListener("click", () => downloadBoard(store.getState()));

// Broadcast this client's pointer over the board, throttled to ~30 sends a
// second (always delivering the last position). pointerleave clears our cursor
// for everyone and cancels any pending send, so no stale position lands after it.
const cursorBoard = document.getElementById("board");
if (cursorBoard) {
  const sendMove = throttle((/** @type {PointerEvent} */ e) => {
    const frac = toBoardFraction({ x: e.clientX, y: e.clientY }, boardMetrics(cursorBoard));
    store.sendCursor(frac.x, frac.y);
  }, 33);
  cursorBoard.addEventListener("pointermove", /** @type {EventListener} */ (sendMove));
  cursorBoard.addEventListener("pointerleave", () => {
    sendMove.cancel();
    store.clearCursor();
  });
}

// --- Report export
document.querySelectorAll("[data-export]").forEach((btn) =>
  btn.addEventListener("click", () => {
    exportReport(store.getState(), btn.getAttribute("data-export"));
    btn.closest("details")?.removeAttribute("open"); // collapse the menu after a pick
  }),
);

// --- Facilitator controls, Copy for Confluence
const facilitator = wireFacilitator({ store, getPlan: () => store.getState(), flash, origin: location.origin });
facilitator.setRole(session.isFacilitator, session.teamLink);
facilitatorRef = facilitator;
