// @ts-check
/** Plain-English summary of a Jira import, shown before the plan is created. */

/**
 * @typedef {object} JiraReport
 * @property {number} epics @property {number} stories @property {number} deps
 * @property {string[]} missing
 * @property {{ subtasks: number, done: number, incomplete: number, duplicates: number, aboveEpic: number }} skipped
 * @property {{ parentNotInExport: number, parentNotEpic: number }} noEpic
 * @property {{ defaulted: number, rounded: number }} points
 * @property {number} linksDropped
 * @property {{ cleaned: number, shortened: number }} text
 */

/** @param {number} n @param {string} one @param {string} many */
const noun = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** @type {Record<string, string>} */
const MISSING_COPY = {
  Parent: "no Parent column, stories have no epic",
  "Status category": "no Status category column, Done tickets not filtered",
  points: "no points column, all stories set to 1",
  Rank: "no Rank column, file order kept",
};

/** @param {JiraReport} r @returns {Array<[number, string]>} count and its copy, in display order */
function countedItems(r) {
  const parent = r.noEpic.parentNotInExport;
  return [
    [r.skipped.subtasks, `Skipped ${noun(r.skipped.subtasks, "sub-task", "sub-tasks")}`],
    [r.skipped.done, `Skipped ${r.skipped.done} done`],
    [r.skipped.incomplete, `Skipped ${noun(r.skipped.incomplete, "incomplete row", "incomplete rows")}`],
    [r.skipped.duplicates, `Skipped ${noun(r.skipped.duplicates, "duplicate", "duplicates")}`],
    [r.skipped.aboveEpic, `Skipped ${noun(r.skipped.aboveEpic, "ticket", "tickets")} above epic level`],
    [r.points.defaulted, `${noun(r.points.defaulted, "story had", "stories had")} no points, set to 1`],
    [r.points.rounded, `${noun(r.points.rounded, "point value", "point values")} rounded up`],
    [r.text.cleaned, `${noun(r.text.cleaned, "title", "titles")} had hidden characters removed`],
    [r.text.shortened, `${noun(r.text.shortened, "title", "titles")} shortened to 200 characters`],
    [r.linksDropped, `${noun(r.linksDropped, "link", "links")} to tickets outside the import dropped`],
    [parent, `${parent} ${parent === 1 ? "story's" : "stories'"} parent wasn't in the export, so no epic. Include epics in the filter`],
    [r.noEpic.parentNotEpic, `${noun(r.noEpic.parentNotEpic, "story", "stories")} under a parent that isn't an epic`],
  ];
}

/** @param {JiraReport} r @returns {string[]} one or two lines */
export function summaryLines(r) {
  const head = `Jira: ${noun(r.epics, "epic", "epics")} · ${noun(r.stories, "story", "stories")} · ${noun(r.deps, "dependency", "dependencies")}`;
  const items = countedItems(r).filter(([n]) => n > 0).map(([, text]) => text);
  for (const m of r.missing) items.push(MISSING_COPY[m]);
  return items.length ? [head, items.join(" · ")] : [head];
}
