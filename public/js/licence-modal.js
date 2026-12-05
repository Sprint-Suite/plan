// @ts-check
/** Opens the licence in a dialog from any a[data-licence-modal]; without showModal the link navigates. */

import { LICENCE_TITLE, LICENCE_VERSION, LICENCE_EFFECTIVE, LICENCE_HTML } from "./licence-text.js";
import { buildDialog, showDialog, plainClickOn } from "./modal-dialog.js";

const TITLE_ID = "licence-modal-title";
/** @type {HTMLDialogElement | null} */
let dialog = null;
/** @type {HTMLElement | null} */
let trigger = null;

/** @param {HTMLElement} link */
function openLicence(link) {
  dialog ??= buildDialog(
    { id: TITLE_ID, className: "", title: LICENCE_TITLE, meta: `Version ${LICENCE_VERSION} · Effective ${LICENCE_EFFECTIVE}` },
    LICENCE_HTML,
    () => trigger,
  );
  if (dialog.open) return;
  trigger = link;
  showDialog(dialog, TITLE_ID);
}

if (typeof HTMLDialogElement === "function" && "showModal" in HTMLDialogElement.prototype) {
  document.addEventListener("click", (e) => {
    const link = plainClickOn(e, "data-licence-modal");
    if (!link) return;
    e.preventDefault();
    openLicence(link);
  });
}
