// @ts-check
/** A <dialog> shell shared by the licence and privacy pop-ups. Escape and backdrop click close it. */

/**
 * @param {{ id: string, className: string, title: string, meta?: string }} o
 * @param {Node[] | string} body block nodes, or trusted static HTML
 * @param {() => HTMLElement | null} getTrigger the element to refocus on close
 * @returns {HTMLDialogElement}
 */
export function buildDialog({ id, className, title, meta }, body, getTrigger) {
  const dlg = document.createElement("dialog");
  dlg.className = `licence-modal ${className}`;
  dlg.setAttribute("aria-labelledby", id);
  dlg.innerHTML = `
    <header class="licence-modal__head">
      <h2 id="${id}" tabindex="-1">${title}</h2>
      ${meta ? `<p class="licence-modal__meta">${meta}</p>` : ""}
    </header>
    <div class="licence-modal__body"></div>
    <footer class="licence-modal__foot">
      <button type="button" class="btn btn-ghost licence-modal__close">Close</button>
    </footer>`;
  const bodyEl = /** @type {HTMLElement} */ (dlg.querySelector(".licence-modal__body"));
  if (typeof body === "string") bodyEl.innerHTML = body;
  else bodyEl.append(...body);
  dlg.querySelector(".licence-modal__close")?.addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener("close", () => {
    const t = getTrigger();
    if (t?.isConnected) t.focus();
  });
  document.body.appendChild(dlg);
  return dlg;
}

/** @param {HTMLDialogElement} dlg @param {string} titleId */
export function showDialog(dlg, titleId) {
  dlg.showModal();
  const body = dlg.querySelector(".licence-modal__body");
  if (body) body.scrollTop = 0;
  /** @type {HTMLElement | null} */ (dlg.querySelector("#" + titleId))?.focus();
}

/** @param {MouseEvent} e @param {string} attr @returns {HTMLAnchorElement | null} a plain left-click on a matching link */
export function plainClickOn(e, attr) {
  const link = e.target instanceof Element ? e.target.closest(`a[${attr}]`) : null;
  if (!link || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  return /** @type {HTMLAnchorElement} */ (link);
}
