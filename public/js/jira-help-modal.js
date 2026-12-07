// @ts-check
/** Opens the "How to export from Jira" dialog from any [data-jira-help] button and wires its Copy buttons. */

import { JIRA_HELP_HTML } from "./jira-help-text.js";
import { buildDialog, showDialog } from "./modal-dialog.js";

const TITLE_ID = "jira-help-title";
const RESET_MS = 1500;
/** @type {HTMLDialogElement | null} */
let dialog = null;
/** @type {HTMLElement | null} */
let trigger = null;

/** @param {HTMLElement} btn @param {string} text */
function flashLabel(btn, text) {
  btn.textContent = text;
  setTimeout(() => { btn.textContent = "Copy"; }, RESET_MS);
}

/** @param {HTMLElement} btn */
function copyQuery(btn) {
  const text = btn.parentElement?.querySelector("[data-jql]")?.textContent ?? "";
  const write = navigator.clipboard?.writeText(text);
  if (!write) return flashLabel(btn, "Select and copy");
  write.then(() => flashLabel(btn, "Copied"), () => flashLabel(btn, "Select and copy"));
}

/** @param {HTMLElement} link */
function openHelp(link) {
  if (!dialog) {
    dialog = buildDialog({ id: TITLE_ID, className: "jira-help-modal", title: "How to export from Jira" }, JIRA_HELP_HTML, () => trigger);
    dialog.addEventListener("click", (e) => {
      const btn = e.target instanceof Element ? e.target.closest("[data-copy-jql]") : null;
      if (btn) copyQuery(/** @type {HTMLElement} */ (btn));
    });
  }
  if (dialog.open) return;
  trigger = link;
  showDialog(dialog, TITLE_ID);
}

document.addEventListener("click", (e) => {
  const link = e.target instanceof Element ? e.target.closest("[data-jira-help]") : null;
  if (link) openHelp(/** @type {HTMLElement} */ (link));
});
