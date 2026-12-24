const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeLintConfigUpdate } = require("../quality/wiki-lint-config.js");

test("normalizeLintConfigUpdate preserves config and normalizes remediation switches", () => {
  const config = normalizeLintConfigUpdate({
    custom: "kept"
  }, {
    mode: "trust-ai",
    autoApplyKinds: [" rebuild_citations ", "", "unknown_kind"],
    remediationEnabled: true,
    remediationAutoApply: false
  }, () => ["clean_source_text"]);

  assert.deepEqual(config, {
    custom: "kept",
    mode: "trust-ai",
    autoApplyKinds: ["rebuild_citations"],
    remediationEnabled: true,
    remediationAutoApply: false
  });
});

test("normalizeLintConfigUpdate defaults to review-first and disabled remediation", () => {
  assert.deepEqual(normalizeLintConfigUpdate({}, {}, () => ["clean_source_text"]), {
    mode: "review-first",
    autoApplyKinds: ["clean_source_text"],
    remediationEnabled: false,
    remediationAutoApply: false
  });
});
