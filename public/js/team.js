// @ts-check
/** The board's Team panel: who is in the plan right now, with their cursor colour. */

/** @param {number} n */
export function teamCountLabel(n) {
  return n === 0 ? "Nobody online" : `${n} online`;
}

/** @param {{ name: string, colour?: string }} p */
function memberRow(p) {
  const row = document.createElement("li");
  row.className = "member";
  const dot = document.createElement("span");
  dot.className = "member-dot";
  dot.setAttribute("aria-hidden", "true");
  if (p.colour) dot.style.background = p.colour;
  const name = document.createElement("span");
  name.className = "member-name";
  name.textContent = p.name;
  row.append(dot, name);
  return row;
}

/**
 * Replace the panel's contents with the current participants.
 * @param {HTMLElement} host @param {Array<{ id: string, name: string, colour?: string }>} participants
 */
export function renderTeam(host, participants) {
  const head = document.createElement("div");
  head.className = "sh-team__head";
  const title = document.createElement("h2");
  title.id = "team-title";
  title.textContent = "Team";
  const count = document.createElement("span");
  count.className = "sh-count";
  count.textContent = teamCountLabel(participants.length);
  head.append(title, count);
  const list = document.createElement("ul");
  list.className = "sh-team__list";
  list.append(...participants.map(memberRow));
  host.replaceChildren(head, list);
}
