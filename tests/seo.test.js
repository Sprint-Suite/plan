// @ts-check
// Plan boards are private team pages and must stay out of search results;
// the public pages must stay indexable and discoverable from robots.txt.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";

import { openDb } from "../server/db.js";
import { startServer } from "../server/server.js";

const NOINDEX = /<meta name="robots" content="noindex"/;

/** @type {any} */ let db;
/** @type {any} */ let server;
before(async () => { db = openDb(":memory:"); server = await startServer({ db, port: 0, serveStatic: true }); });
after(() => { server.close(); db.close(); });

/** @param {string} path */
async function body(path) {
  const res = await fetch(`${server.httpUrl}${path}`);
  assert.equal(res.status, 200, path);
  return res.text();
}

test("a plan board is marked noindex", async () => {
  assert.match(await body("/plan/abcdefghijklmnopqrstuv"), NOINDEX);
});

test("the splash and privacy pages are indexable", async () => {
  assert.doesNotMatch(await body("/"), NOINDEX);
  assert.doesNotMatch(await body("/privacy"), NOINDEX);
});

test("the favicon files are served", async () => {
  for (const path of ["/favicon.ico", "/favicon.svg", "/apple-touch-icon.png"]) {
    const res = await fetch(`${server.httpUrl}${path}`);
    assert.equal(res.status, 200, path);
  }
});

test("robots.txt points at a sitemap that lists the public pages", async () => {
  assert.match(await body("/robots.txt"), /^Sitemap: https:\/\/sprintplan\.uk\/sitemap\.xml$/m);
  const sitemap = await body("/sitemap.xml");
  assert.match(sitemap, /<loc>https:\/\/sprintplan\.uk\/<\/loc>/);
  assert.match(sitemap, /<loc>https:\/\/sprintplan\.uk\/privacy<\/loc>/);
});

test("the splash carries the quarterly planning how-to", async () => {
  const html = await body("/");
  assert.match(html, /<h2 id="howto-title">How to plan a quarter of sprints<\/h2>/);
  assert.match(html, /name="description" content="Free quarterly sprint planning for Scrum and Agile teams\./);
  assert.match(html, /property="og:description" content="Free quarterly sprint planning for Scrum and Agile teams\./);
});
