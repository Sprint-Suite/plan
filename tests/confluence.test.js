// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { createInitialState, reduce } from "../public/js/store.js";
import { ActionTypes, moveStory } from "../public/js/actions.js";
import { reportModel } from "../public/js/report.js";
import { toConfluenceHtml } from "../public/js/confluence.js";

const A = ActionTypes;

function plan() {
  let s = createInitialState("2026-07-06");
  s = reduce(s, { type: A.SET_PLAN_TITLE, payload: '<b>"x"</b> 🚀' });
  s = reduce(s, { type: A.ADD_EPIC, payload: { id: "E1", title: "Ep <i>" } });
  s = reduce(s, { type: A.ADD_STORY, payload: { id: "S1", title: "Blocker <u>", summary: "", points: 3, epicId: "E1" } });
  s = reduce(s, { type: A.ADD_STORY, payload: { id: "S2", title: "Later", summary: "", points: 5, epicId: null } });
  s = reduce(s, { type: A.ADD_STORY, payload: { id: "S3", title: "Back", summary: "", points: 2, epicId: null } });
  s = reduce(s, moveStory({ storyId: "S1", target: { kind: "sprint", index: 0 }, beforeId: null }));
  s = reduce(s, moveStory({ storyId: "S2", target: { kind: "sprint", index: 1 }, beforeId: null }));
  s = reduce(s, { type: A.LINK_DEP, payload: { id: "D1", blockerId: "S1", blockedId: "S2" } });
  return s;
}

test("escapes titles, epics and names", () => {
  const html = toConfluenceHtml(reportModel(plan()));
  assert.ok(html.includes("<h1>&lt;b&gt;&quot;x&quot;&lt;/b&gt; 🚀</h1>"));
  assert.ok(html.includes("Ep &lt;i&gt;"));
  assert.ok(html.includes("Blocker &lt;u&gt;"));
  assert.ok(!/<(b|i|u)>/.test(html));
});

test("one table per sprint plus backlog, with the documented columns", () => {
  const m = reportModel(plan());
  const html = toConfluenceHtml(m);
  assert.equal(html.match(/<table>/g)?.length, m.sprints.length + 1);
  assert.equal(
    html.match(/<th>Story<\/th><th>Epic<\/th><th>Points<\/th><th>Blocked by<\/th>/g)?.length,
    m.sprints.length + 1,
  );
  assert.match(html, /<h2>Sprint 1 \(2026-07-06 – [\d-]+\)<\/h2>/);
  assert.match(html, /<h2>Backlog<\/h2>/);
});

test("stretch and blocked-by are shown", () => {
  let s = plan();
  s = reduce(s, { type: A.SET_STORY_STRETCH, payload: { id: "S2", stretch: true } });
  const html = toConfluenceHtml(reportModel(s));
  assert.ok(html.includes("<td>Later (stretch)</td>"));
  assert.ok(html.includes("<td>Blocker &lt;u&gt;</td></tr>"));
  assert.ok(html.includes("<td>Back</td><td></td><td>2</td><td></td></tr>"));
});
