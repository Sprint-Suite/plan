// @ts-check
/**
 * Facilitator controls (share link, link rotation, close), the closed-plan
 * overlay, and Copy for Confluence.
 */

import { el } from "./dom.js";
import { openModal, confirmModal } from "./modal.js";
import { reportModel, toMarkdown } from "./report.js";
import { toConfluenceHtml } from "./confluence.js";
import { exportReport } from "./downloads.js";
import { planIdFromPath, takeNewPlanSecrets, safeStorage, clearTokenIf } from "./session.js";

const ROLE_LOST = "You're no longer a Facilitator on this plan.";
const COPIED = "Copied. Paste it into a Confluence page.";

/**
 * @typedef {{ store: { command: (name: string) => Promise<{ ok: boolean, link?: string, reason?: string }> },
 *   getPlan: () => import("./store.js").PlanState, flash: (text: string) => void, origin: string }} Deps
 */

const ENDED = "The Facilitator has ended this session. Ask them for the new link to rejoin.";

/** Block the page: the plan is gone, or this person was removed. Not dismissable, above every modal. @param {string} [message] */
export function showClosed(message) {
  const overlay = document.getElementById("closed-overlay");
  if (!overlay) return;
  const text = document.getElementById("closed-text");
  if (message && text) text.textContent = message;
  for (const node of Array.from(document.body.children)) if (node !== overlay) node.toggleAttribute("inert", true);
  overlay.hidden = false;
  overlay.querySelector("a")?.focus();
}

/** This tab was removed by End session: forget its token unless another tab has replaced it. @param {string | undefined} token */
export function showEnded(token) {
  const planId = planIdFromPath(location.pathname);
  if (planId && token) clearTokenIf(safeStorage(() => localStorage), planId, token);
  showClosed(ENDED);
}

/** @param {string} label @param {() => void} onClick @param {string} [cls] */
function button(label, onClick, cls = "btn btn-ghost") {
  const b = el("button", cls, label);
  b.setAttribute("type", "button");
  b.addEventListener("click", onClick);
  return b;
}

/** @param {HTMLElement[]} buttons */
function footerOf(buttons) {
  const footer = el("div", "modal-footer");
  const right = el("div", "modal-footer-right");
  right.append(...buttons);
  footer.append(right);
  return footer;
}

/** A dialog showing one link with a copy button. @param {{ heading: string, note?: string, link: string, flash: (t: string) => void }} o */
function linkDialog({ heading, note, link, flash }) {
  const content = el("div", "modal-body");
  if (note) content.append(el("p", "field-hint", note));
  const input = /** @type {HTMLInputElement} */ (el("input", "input"));
  input.readOnly = true;
  input.value = link;
  input.setAttribute("data-link", "");
  input.setAttribute("aria-label", "Link");
  content.append(input);
  const done = button("Done", () => modal.close());
  const copy = button("Copy link", () => {
    input.select();
    navigator.clipboard?.writeText(link).then(() => flash("Link copied."), () => flash("Select the link and copy it."));
  }, "btn btn-pri");
  const modal = openModal({ heading, content, footer: footerOf([done, copy]) });
  input.select();
}

/** One labelled, copyable link row. @param {string} label @param {string} link @param {(t: string) => void} flash */
function linkRow(label, link, flash) {
  const row = el("div", "link-row");
  const input = /** @type {HTMLInputElement} */ (el("input", "input"));
  input.readOnly = true;
  input.value = link;
  input.setAttribute("aria-label", label);
  const copy = button("Copy", () => {
    input.select();
    navigator.clipboard?.writeText(link).then(() => flash(`${label} copied.`), () => flash("Select the link and copy it."));
  });
  row.append(el("p", "field-label", label), input, copy);
  return row;
}

/**
 * The one-time links panel after creating a plan. Shown only when the splash
 * left both secrets; the stored copy is gone after this call.
 * @param {Pick<Deps, "flash" | "origin">} deps
 */
export function showNewPlanLinks({ flash, origin }) {
  const planId = planIdFromPath(location.pathname);
  const secrets = planId && takeNewPlanSecrets(safeStorage(() => sessionStorage), planId);
  if (!planId || !secrets) return;
  const base = `${origin}/plan/${planId}`;
  const content = el("div", "modal-body");
  content.append(
    linkRow("Team link", `${base}#t=${secrets.teamSecret}`, flash),
    linkRow("Facilitator link", `${base}#f=${secrets.facilitatorSecret}`, flash),
    el("p", "field-hint", "Keep the Facilitator link private: it lets you close the plan."),
  );
  const modal = openModal({ heading: "Your plan is ready", content, footer: footerOf([button("Done", () => modal.close(), "btn btn-pri")]) });
}

/** Select every node inside `node`. @param {HTMLElement} node */
function selectAll(node) {
  const range = document.createRange();
  range.selectNodeContents(node);
  const sel = getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

/** Manual copy when the clipboard API is unavailable. @param {string} html already escaped by toConfluenceHtml */
function fallbackDialog(html) {
  const content = el("div", "modal-body");
  content.append(el("p", "field-hint", "Select all and copy, then paste into Confluence."));
  const region = el("div", "confluence-copy");
  region.contentEditable = "true";
  region.setAttribute("data-confluence", "");
  region.innerHTML = html;
  content.append(region);
  const modal = openModal({ heading: "Copy for Confluence", content, footer: footerOf([button("Done", () => modal.close())]) });
  region.focus();
  selectAll(region);
}

/** @param {Pick<Deps, "getPlan" | "flash">} deps */
async function copyForConfluence({ getPlan, flash }) {
  const model = reportModel(getPlan());
  const html = toConfluenceHtml(model);
  try {
    await navigator.clipboard.write([new ClipboardItem({
      "text/html": new Blob([html], { type: "text/html" }),
      "text/plain": new Blob([toMarkdown(model)], { type: "text/plain" }),
    })]);
    flash(COPIED);
  } catch {
    fallbackDialog(html);
  }
}

/** Run a Facilitator command; report a refusal. @param {Deps} deps @param {string} name */
async function runCommand({ store, flash }, name) {
  const result = await store.command(name);
  if (!result.ok) flash("That didn't work. Try again.");
  return result;
}

/** @param {Deps} deps @param {string} name @param {{ heading: string, note?: string }} shown */
async function rotateAndShow(deps, name, shown) {
  const result = await runCommand(deps, name);
  if (result.ok && result.link) linkDialog({ ...shown, link: deps.origin + result.link, flash: deps.flash });
}

/** @param {Deps} deps */
function closeDialog(deps) {
  const content = el("div", "modal-body");
  content.append(el("p", "field-hint", "Save a copy before you close. Nobody can open this plan afterwards."));
  const row = el("div", "close-exports");
  const state = () => deps.getPlan();
  row.append(
    button("Markdown", () => exportReport(state(), "md")),
    button("HTML", () => exportReport(state(), "html")),
    button("CSV", () => exportReport(state(), "csv")),
    button("Copy for Confluence", () => copyForConfluence(deps)),
  );
  content.append(row);
  const cancel = button("Cancel", () => modal.close());
  const close = button("Close plan for everyone", () => {
    modal.close();
    runCommand(deps, "close");
  }, "btn btn-danger");
  const modal = openModal({ heading: "Close plan", content, footer: footerOf([cancel, close]) });
}

/** @param {Deps} deps @returns {Record<string, () => void>} */
function menuActions(deps) {
  return {
    newTeamLink: () => confirmModal({
      heading: "New share link",
      message: "The current link will stop admitting new people. People already in the plan stay.",
      confirmLabel: "Create new link",
      onConfirm: () => rotateAndShow(deps, "newTeamLink", { heading: "New share link" }),
    }),
    newFacilitatorLink: () => confirmModal({
      heading: "New Facilitator link",
      message: "Anyone else with Facilitator access loses it.",
      confirmLabel: "Create new link",
      onConfirm: () => rotateAndShow(deps, "newFacilitatorLink", { heading: "New Facilitator link", note: "Keep this private." }),
    }),
    endSession: () => confirmModal({
      heading: "End session",
      message: "Everyone except Facilitators leaves the plan now. The board stays as it is. You'll get a new share link to send when you start again. Anyone with the Facilitator link can still get in: use New Facilitator link first if it has gone further than it should.",
      confirmLabel: "End session",
      danger: true,
      onConfirm: () => rotateAndShow(deps, "endSession", { heading: "Session ended" }),
    }),
    close: () => closeDialog(deps),
  };
}

/**
 * @param {Deps} deps
 * @returns {{ setRole: (isFacilitator: boolean, teamLink?: string) => void, setTeamLink: (link: string) => void }}
 */
export function wireFacilitator(deps) {
  const controls = /** @type {HTMLElement} */ (document.getElementById("fac-controls"));
  let isFacilitator = false;
  let teamLink = "";
  const actions = menuActions(deps);
  showNewPlanLinks(deps);

  document.getElementById("fac-share")?.addEventListener("click", () => {
    if (teamLink) linkDialog({ heading: "Share this plan", link: deps.origin + teamLink, flash: deps.flash });
  });
  for (const item of Array.from(document.querySelectorAll("[data-fac]"))) {
    item.addEventListener("click", () => {
      item.closest("details")?.removeAttribute("open");
      actions[/** @type {string} */ (item.getAttribute("data-fac"))]?.();
    });
  }
  document.getElementById("export-confluence")?.addEventListener("click", (e) => {
    /** @type {HTMLElement} */ (e.currentTarget).closest("details")?.removeAttribute("open");
    copyForConfluence(deps);
  });

  return {
    setRole(next, link) {
      if (isFacilitator && !next) deps.flash(ROLE_LOST);
      isFacilitator = next;
      controls.hidden = !next;
      if (link) teamLink = link;
    },
    setTeamLink(link) { teamLink = link; },
  };
}
