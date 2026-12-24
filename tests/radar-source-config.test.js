"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { getRadarSourceSnapshotMaxBytes } = require("../shared/runtime-config.js");
test("radar source snapshot byte cap has a bounded central configuration", () => {
  assert.equal(getRadarSourceSnapshotMaxBytes({}), 4 * 1024 * 1024);
  assert.equal(getRadarSourceSnapshotMaxBytes({ RADAR_SOURCE_SNAPSHOT_MAX_BYTES: "16" }), 16);
  for (const value of ["0", "-1", "NaN", "1.1", String(16 * 1024 * 1024 + 1)]) {
    assert.throws(() => getRadarSourceSnapshotMaxBytes({ RADAR_SOURCE_SNAPSHOT_MAX_BYTES: value }));
  }
});
