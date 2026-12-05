// @ts-check
/** Opens the licence in a dialog from any a[data-licence-modal]; without showModal the link navigates. */

import { LICENCE_TITLE, LICENCE_VERSION, LICENCE_EFFECTIVE, LICENCE_HTML } from "./licence-text.js";
import { buildDialog, showDialog, plainClickOn } from "./modal-dialog.js";

const TITLE_ID = "licence-modal-title";

/** Plan's scope note, kept outside LICENCE_HTML so the shared wording stays identical across the apps. */
const SCOPE_HTML = `<p class="legal-meta">These terms cover your use of the hosted Sprint Plan service at sprintplan.uk.
  Sprint Plan's source code is licensed separately under the
  <a class="lnk" href="https://github.com/Sprint-Suite/plan/blob/main/LICENSE" target="_blank" rel="noopener">GNU AGPL-3.0</a>,
  and nothing in these terms limits your rights under it. How Sprint Plan handles your data is set out in its
  <a class="lnk" href="/privacy" target="_blank" rel="noopener">Privacy notice</a>.</p>`;
/** @type {HTMLDialogElement | null} */
let dialog = null;
/** @type {HTMLElement | null} */
let trigger = null;

/** @param {HTMLElement} link */
function openLicence(link) {
  dialog ??= buildDialog(
    { id: TITLE_ID, className: "", title: LICENCE_TITLE, meta: `Version ${LICENCE_VERSION} · Effective ${LICENCE_EFFECTIVE}` },
    SCOPE_HTML + LICENCE_HTML,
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
