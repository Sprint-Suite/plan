// @ts-check
/**
 * Opens the privacy note in a dialog from any a[data-privacy-modal]. The text
 * is read from /privacy so that page stays the only copy: every h2, p and ul
 * in its <main>. Without showModal, or if the fetch fails, the link navigates.
 */

import { buildDialog, showDialog, plainClickOn } from "./modal-dialog.js";

const TITLE_ID = "privacy-modal-title";
/** @type {HTMLDialogElement | null} */
let dialog = null;
/** @type {Promise<HTMLDialogElement> | null} */
let loading = null;
/** @type {HTMLElement | null} */
let trigger = null;

/** Section headings sit under the dialog's own h2. @param {Element} node */
function importBlock(node) {
  if (node.tagName !== "H2") return document.importNode(node, true);
  const h3 = document.createElement("h3");
  h3.append(...Array.from(node.childNodes, (n) => document.importNode(n, true)));
  return h3;
}

/** @param {string} href */
async function loadBlocks(href) {
  const res = await fetch(href);
  if (!res.ok) throw new Error(`privacy fetch ${res.status}`);
  const doc = new DOMParser().parseFromString(await res.text(), "text/html");
  const source = Array.from(doc.querySelectorAll("main > h2, main > p, main > ul"));
  if (!source.some((n) => n.tagName === "P")) throw new Error("privacy text missing");
  const nodes = source.map(importBlock);
  for (const n of nodes) n.querySelectorAll("a").forEach((a) => a.classList.add("lnk"));
  return nodes;
}

/** @param {HTMLAnchorElement} link */
async function openPrivacy(link) {
  if (dialog?.open) return;
  try {
    loading ??= loadBlocks(link.href).then((blocks) =>
      buildDialog({ id: TITLE_ID, className: "privacy-modal", title: "Privacy" }, blocks, () => trigger));
    dialog = await loading;
  } catch {
    loading = null;
    location.assign(link.href);
    return;
  }
  if (dialog.open) return;
  trigger = link;
  showDialog(dialog, TITLE_ID);
}

if (typeof HTMLDialogElement === "function" && "showModal" in HTMLDialogElement.prototype) {
  document.addEventListener("click", (e) => {
    const link = plainClickOn(e, "data-privacy-modal");
    if (!link) return;
    e.preventDefault();
    openPrivacy(link);
  });
}
