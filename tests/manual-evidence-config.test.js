"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { getManualEvidenceSourceRetryRetentionConfig } = require("../shared/runtime-config/manual-evidence-config.js");

test("source retry retention config is explicit and bounded", () => {
  assert.deepEqual(getManualEvidenceSourceRetryRetentionConfig({}), {
    enabled: true, minimumAgeMs: 30 * 86400000, limit: 100
  });
  assert.deepEqual(getManualEvidenceSourceRetryRetentionConfig({
    FINANCING_RADAR_SOURCE_RETRY_RETENTION_ENABLED: "false",
    FINANCING_RADAR_SOURCE_RETRY_RETENTION_DAYS: "90",
    FINANCING_RADAR_SOURCE_RETRY_RETENTION_BATCH: "12"
  }), { enabled: false, minimumAgeMs: 90 * 86400000, limit: 12 });
  for (const env of [{ FINANCING_RADAR_SOURCE_RETRY_RETENTION_ENABLED: "maybe" },
    { FINANCING_RADAR_SOURCE_RETRY_RETENTION_DAYS: "0" },
    { FINANCING_RADAR_SOURCE_RETRY_RETENTION_BATCH: "1001" }]) {
    assert.throws(() => getManualEvidenceSourceRetryRetentionConfig(env), TypeError);
  }
});
