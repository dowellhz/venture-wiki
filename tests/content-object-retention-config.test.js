"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { getContentObjectRetentionConfig } = require("../shared/runtime-config.js");

test("content object retention config has bounded automatic defaults", () => {
  const config = getContentObjectRetentionConfig({});
  assert.equal(config.enabled, true);
  assert.equal(config.minimumAgeMs, 30 * 86400000);
  assert.equal(config.quarantineAgeMs, 30 * 86400000);
  assert.equal(config.batchSize, 100);
  assert.equal(config.maxReferences, 100000);
});

test("content object retention config rejects unsafe bounds", () => {
  assert.throws(() => getContentObjectRetentionConfig({ CONTENT_OBJECT_RETENTION_DAYS: "1" }), /RETENTION_DAYS/);
  assert.throws(() => getContentObjectRetentionConfig({ CONTENT_OBJECT_RETENTION_BATCH: "0" }), /RETENTION_BATCH/);
  assert.throws(() => getContentObjectRetentionConfig({ CONTENT_OBJECT_RETENTION_ENABLED: "sometimes" }), /ENABLED/);
});
