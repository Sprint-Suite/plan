// @ts-check
/**
 * Confluence-pasteable HTML (headings and plain tables, no styles) over the
 * report model. DOM-free; every interpolated value is HTML-escaped.
 */

import { htmlEscape as h } from "./report.js";

/**
 * @typedef {ReturnType<typeof import("./report.js").reportModel>} ReportModel
 * @typedef {ReportModel["backlog"][number]} Row
 */

/** @param {Row[]} rows */
function storyTable(rows) {
  const body = rows
    .map(
      (r) =>
        `<tr><td>${h(r.title)}${r.stretch ? " (stretch)" : ""}</td><td>${h(r.epicTitle ?? "")}</td>` +
        `<td>${r.points}</td><td>${r.blockedBy.map(h).join(", ")}</td></tr>`,
    )
    .join("");
  return (
    "<table><thead><tr><th>Story</th><th>Epic</th><th>Points</th><th>Blocked by</th></tr></thead>" +
    `<tbody>${body}</tbody></table>`
  );
}

/**
 * @param {ReportModel} model
 * @returns {string}
 */
export function toConfluenceHtml(model) {
  const out = [`<h1>${h(model.header.title ?? "Sprint Plan")}</h1>`];
  model.sprints.forEach((sp, i) => {
    out.push(
      `<h2>Sprint ${i + 1} (${h(sp.startDate)} – ${h(sp.endDate)})</h2>`,
      `<p>${sp.placed} of ${sp.capacity} points committed</p>`,
      storyTable(sp.stories),
    );
  });
  out.push("<h2>Backlog</h2>", storyTable(model.backlog));
  return out.join("\n");
}
