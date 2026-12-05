// @ts-check
import { test } from "node:test";
import assert from "node:assert/strict";
import { teamCountLabel } from "../public/js/team.js";

test("team count reads 'n online', and 'Nobody online' when empty", () => {
  assert.equal(teamCountLabel(1), "1 online");
  assert.equal(teamCountLabel(2), "2 online");
  assert.equal(teamCountLabel(0), "Nobody online");
});
