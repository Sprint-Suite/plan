// @ts-check
/** Wires the splash form: Turnstile, optional starting board, plan creation. */

import { mountTurnstile } from "./turnstile-widget.js";
import { safeStorage, readItem } from "./session.js";
import { SAVED_BOARD_KEY, savedBoardFromStorage, savedBoardFromFile, createErrorMessage, enterPlanUrl, fileZoneLabel } from "./splash.js";

const VERIFY_COPY = "Verification couldn't load. Check any content blocker for challenges.cloudflare.com, then reload.";

/** @param {string} id */
const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
const form = /** @type {HTMLFormElement} */ ($("create-plan-form"));
const planInput = /** @type {HTMLInputElement} */ ($("plan-name-input"));
const nameInput = /** @type {HTMLInputElement} */ ($("your-name-input"));
const fileInput = /** @type {HTMLInputElement} */ ($("board-file-input"));
const savedBox = /** @type {HTMLInputElement} */ ($("use-saved-input"));
const button = /** @type {HTMLButtonElement} */ ($("create-plan-button"));
const errorEl = $("create-error");
const fileName = $("board-file-name");
const fileRemove = $("board-file-remove");

/** @type {string | null} */
let turnstileToken = null;
/** @type {{ reset: () => void } | null} */
let widget = null;
let verifyBroken = false;

/** @param {string} message */
function showError(message) {
  errorEl.textContent = message;
  errorEl.hidden = message === "";
}

function syncButton() {
  button.disabled = verifyBroken || turnstileToken === null;
}

/** @param {boolean} pending */
function setPending(pending) {
  button.setAttribute("aria-busy", String(pending));
  button.disabled = pending || verifyBroken || turnstileToken === null;
}

function resetWidget() {
  turnstileToken = null;
  widget?.reset();
  syncButton();
}

function showVerifyUnavailable() {
  verifyBroken = true;
  turnstileToken = null;
  showError(VERIFY_COPY);
  syncButton();
}

/** The board to start from: a chosen file wins over the saved browser plan. @returns {Promise<{ plan?: any, error?: string }>} */
async function chosenBoard() {
  const file = fileInput.files?.[0];
  if (file) {
    try {
      const r = savedBoardFromFile(JSON.parse(await file.text()));
      return r.ok ? { plan: r.plan } : { error: `That file can't be used: ${r.reason}.` };
    } catch {
      return { error: "That file isn't valid JSON." };
    }
  }
  if (savedBox.checked) {
    const r = savedBoardFromStorage(readItem(safeStorage(() => localStorage), SAVED_BOARD_KEY));
    return r.ok ? { plan: r.plan } : { error: "The plan saved in this browser can't be read." };
  }
  return {};
}

/** @param {{ planId: string, teamSecret: string, facilitatorSecret: string, participantToken: string }} c @param {string} name */
function enterPlan(c, name) {
  const stores = { local: safeStorage(() => localStorage), tab: safeStorage(() => sessionStorage) };
  location.assign(enterPlanUrl(c, name, stores));
}

/** @param {object} payload @param {boolean} hasBoard @param {string} yourName */
async function postPlan(payload, hasBoard, yourName) {
  try {
    const res = await fetch("/api/plans", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 201) return enterPlan(body, yourName);
    showError(createErrorMessage(res.status, body.error, hasBoard));
  } catch {
    showError(createErrorMessage(0, undefined, false));
  }
  resetWidget();
  setPending(false);
}

/** @param {Event} event */
async function createPlan(event) {
  event.preventDefault();
  const planName = planInput.value.trim();
  const yourName = nameInput.value.trim();
  if (!planName || !yourName) return showError("Enter a plan name and your name.");
  if (!turnstileToken) return;
  showError("");
  setPending(true);
  const board = await chosenBoard();
  if (board.error) {
    setPending(false);
    return showError(board.error);
  }
  await postPlan({ planName, yourName, turnstileToken, plan: board.plan }, board.plan !== undefined, yourName);
}

/** Show the chosen file's name, and Remove only when there is one. Call after any change to the file input. */
function syncFileZone() {
  const { text, canRemove } = fileZoneLabel(fileInput.files?.[0]?.name ?? null);
  fileName.textContent = text;
  fileRemove.hidden = !canRemove;
}

function offerSavedBoard() {
  if (savedBoardFromStorage(readItem(safeStorage(() => localStorage), SAVED_BOARD_KEY)).ok) $("use-saved-row").hidden = false;
}

form.addEventListener("submit", createPlan);
fileInput.addEventListener("change", () => {
  if (fileInput.files?.length) savedBox.checked = false;
  syncFileZone();
});
fileRemove.addEventListener("click", () => {
  fileInput.value = "";
  syncFileZone();
  fileInput.focus();
});
savedBox.addEventListener("change", () => {
  if (savedBox.checked) fileInput.value = "";
  syncFileZone();
});
offerSavedBoard();
syncButton();

/**
 * Turnstile loads on the first interaction with the form, not on page load, so
 * a token is issued only to someone about to create a plan (Cloudflare flags a
 * widget whose tokens are mostly never verified).
 */
function startVerify() {
  form.removeEventListener("focusin", startVerify);
  form.removeEventListener("pointerdown", startVerify);
  mountTurnstile("#turnstile-widget", {
    onToken: (token) => {
      turnstileToken = token;
      syncButton();
    },
    onExpired: () => {
      turnstileToken = null;
      syncButton();
    },
    onUnavailable: showVerifyUnavailable,
  }).then((w) => { widget = w; }).catch(showVerifyUnavailable);
}
form.addEventListener("focusin", startVerify);
form.addEventListener("pointerdown", startVerify);
