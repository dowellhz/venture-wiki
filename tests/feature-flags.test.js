const test = require("node:test");
const assert = require("node:assert/strict");

const {
  FEATURE_FLAGS,
  FeatureFlags,
  createFeatureFlags
} = require("../shared/feature-flags.js");

test("FeatureFlags reads static flags and supports runtime enable/disable", () => {
  const flags = new FeatureFlags({ "batch-ingest-v2": false });
  assert.equal(flags.isEnabled("batch-ingest-v2"), false);

  flags.enable("batch-ingest-v2");
  assert.equal(flags.isEnabled("batch-ingest-v2"), true);

  flags.disable("batch-ingest-v2");
  assert.equal(flags.isEnabled("batch-ingest-v2"), false);
});

test("FeatureFlags evaluates resolver flags at runtime", () => {
  let postgresEnabled = false;
  const flags = createFeatureFlags({
    [FEATURE_FLAGS.POSTGRES_STORAGE]: () => postgresEnabled
  });

  assert.equal(flags.isEnabled(FEATURE_FLAGS.POSTGRES_STORAGE), false);
  postgresEnabled = true;
  assert.equal(flags.isEnabled(FEATURE_FLAGS.POSTGRES_STORAGE), true);
});

test("FeatureFlags runs callbacks only when enabled", () => {
  const flags = createFeatureFlags({ "us-company-radar": true, "batch-ingest-v2": false });
  assert.equal(flags.whenEnabled("us-company-radar", () => "ran"), "ran");
  assert.equal(flags.whenEnabled("batch-ingest-v2", () => "skipped"), undefined);
});

test("FeatureFlags can snapshot dynamic flags", () => {
  let notifyEnabled = true;
  const flags = createFeatureFlags({
    [FEATURE_FLAGS.FINANCING_RADAR_FEISHU_NOTIFY]: () => notifyEnabled
  });

  assert.deepEqual(flags.snapshot(), { [FEATURE_FLAGS.FINANCING_RADAR_FEISHU_NOTIFY]: true });
  notifyEnabled = false;
  assert.deepEqual(flags.snapshot(), { [FEATURE_FLAGS.FINANCING_RADAR_FEISHU_NOTIFY]: false });
});
