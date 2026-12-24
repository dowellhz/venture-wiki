"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

test("local smoke fixture writes a usable weekly financing digest", async () => {
  const { bootstrapLocalSmokeFixtures } = await import("../scripts/smoke-local-fixture-service.mjs");
  const writes = [];
  const storage = {
    join: (...parts) => parts.join("/"),
    ensureDir: async (value) => writes.push(["dir", value]),
    writeJson: async (file, value) => writes.push(["json", file, value])
  };

  await bootstrapLocalSmokeFixtures({
    dataDir: "/tmp/smoke-data",
    now: () => "2026-07-13T00:00:00.000Z"
  }, { storage });

  assert.equal(writes[0][1], "/tmp/smoke-data/weekly-financing/smoke-weekly-financing");
  assert.equal(writes[1][1], "/tmp/smoke-data/weekly-financing/smoke-weekly-financing/digest.json");
  assert.equal(writes[1][2].cnEvents.length, 1);
  assert.equal(writes[1][2].generatedAt, "2026-07-13T00:00:00.000Z");
});
