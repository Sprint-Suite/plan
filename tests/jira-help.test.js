// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { JIRA_HELP_HTML } from "../public/js/jira-help-text.js";

const QUERIES = [
  'labels = "PI-4" ORDER BY Rank ASC',
  "key in (NOVA-101, NOVA-106, NOVA-107) ORDER BY Rank ASC",
  'labels = "PI-4" OR key in (NOVA-101, NOVA-102) ORDER BY Rank ASC',
];
const imgs = () => [...JIRA_HELP_HTML.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);

test("help text carries the three JQL queries verbatim", () => {
  const codes = [...JIRA_HELP_HTML.matchAll(/<code data-jql>([\s\S]*?)<\/code>/g)].map((m) => m[1]);
  assert.deepEqual(codes.map((c) => c.replaceAll("&quot;", '"')), QUERIES);
  assert.equal(JIRA_HELP_HTML.match(/data-copy-jql/g)?.length, 3);
});

test("every image has alt text and a local src", () => {
  const list = imgs();
  assert.equal(list.length, 3);
  for (const tag of list) {
    assert.match(tag, /alt="[^"]+"/);
    const src = tag.match(/src="(\/illos\/(?:jira|plan)-[^"]+\.svg)"/)?.[1];
    assert.ok(src, tag);
    assert.ok(existsSync(new URL(`../public${src}`, import.meta.url)), src);
  }
});

test("no script or event-handler attributes in the help HTML", () => {
  assert.doesNotMatch(JIRA_HELP_HTML, /<script/i);
  assert.doesNotMatch(JIRA_HELP_HTML, /\son[a-z]+\s*=/i);
});

test("each illustration is a plain SVG", () => {
  for (const tag of imgs()) {
    const src = /** @type {string} */ (tag.match(/src="([^"]+)"/)?.[1]);
    const svg = readFileSync(new URL(`../public${src}`, import.meta.url), "utf8");
    assert.match(svg, /^\s*(<\?xml[^>]*\?>\s*)?<svg\b/);
    assert.doesNotMatch(svg, /<script/i);
    assert.doesNotMatch(svg, /\son[a-z]+\s*=/i);
    assert.doesNotMatch(svg, /href="http/i);
    assert.ok(svg.length < 8192, `${src} is ${svg.length} bytes`);
  }
});
