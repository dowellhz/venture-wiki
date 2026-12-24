"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("weekly financing digest helpers parse backfill switches", async () => {
  const { shouldIncludeBackfill } = await import("../scripts/weekly-financing-digest-helpers.mjs");

  assert.equal(shouldIncludeBackfill({}), true);
  assert.equal(shouldIncludeBackfill({ "include-backfill": "false" }), false);
  assert.equal(shouldIncludeBackfill({ backfill: "1" }), true);
});

test("weekly financing digest helpers print compact summary", async () => {
  const { printSummary } = await import("../scripts/weekly-financing-digest-helpers.mjs");
  const lines = [];

  printSummary({
    outputDir: "/tmp/weekly",
    events: [{ region: "CN" }, { region: "OVERSEAS" }],
    digest: { from: "2026-07-01", to: "2026-07-07" },
    researchResult: { ok: true, threadId: "thread_1" },
    emailResult: { ok: true, recipients: ["a@example.com"] },
    writeStdout: (line) => lines.push(line)
  });

  assert.match(lines[1], /events=2 cn=1 overseas=1/);
  assert.ok(lines.some((line) => /research=ok thread=thread_1/.test(line)));
  assert.ok(lines.some((line) => /email=sent recipients=1/.test(line)));
});
