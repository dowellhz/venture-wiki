"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("US investment language normalization script defaults to dry-run and requires a valid cutoff", async () => {
  const { parseArgs } = await import("../scripts/normalize-us-company-investment-language.mjs");
  const options = parseArgs(["--since", "2026-08-08T16:00:00.000Z", "--actor", "Codex"]);

  assert.equal(options.execute, false);
  assert.equal(options.since, "2026-08-08T16:00:00.000Z");
  assert.equal(options.actor, "Codex");
  assert.throws(() => parseArgs(["--since", "invalid"]), /valid --since/);
  assert.throws(() => parseArgs(["--since", "2026-08-08T16:00:00.000Z", "--unknown"]), /Unknown argument/);
});
