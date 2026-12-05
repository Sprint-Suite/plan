// @ts-check
/** File downloads: the board .json and the summary reports. */

import { exportPlan } from "./plan-io.js";
import { reportModel, toMarkdown, toHtml, toCsv } from "./report.js";

/** Today's local calendar date as ISO, for download filenames. @returns {string} */
export function todayISO() {
  const now = new Date();
  const pad = (/** @type {number} */ n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Filename-safe slug of the plan title, or a fallback. @param {string | null} title */
function slugify(title) {
  return (title ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "untitled-plan";
}

/** Trigger a browser download of `text` as `filename`. @param {string} text @param {string} filename @param {string} [mime] */
function downloadText(text, filename, mime = "application/json") {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Download a plan as a self-identifying board .json. @param {import("./store.js").PlanState} state */
export function downloadBoard(state) {
  const payload = exportPlan(state, new Date().toISOString());
  downloadText(JSON.stringify(payload, null, 2), `${slugify(state.meta.title)}-${todayISO()}.json`);
}

const REPORT_FORMATS = {
  md: { render: toMarkdown, ext: "md", mime: "text/markdown" },
  html: { render: toHtml, ext: "html", mime: "text/html" },
  csv: { render: toCsv, ext: "csv", mime: "text/csv" },
};

/** A pure read of the state; dispatches nothing. @param {import("./store.js").PlanState} state @param {string | null} format */
export function exportReport(state, format) {
  const spec = format ? REPORT_FORMATS[/** @type {keyof typeof REPORT_FORMATS} */ (format)] : undefined;
  if (!spec) return;
  downloadText(spec.render(reportModel(state)), `${slugify(state.meta.title)}-summary-${todayISO()}.${spec.ext}`, spec.mime);
}
