const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintService } = require("../quality/wiki-lint-service.js");


test("lint config update can use lightweight config storage", async () => {
  let storedConfig = { mode: "review-first", autoApplyKinds: [] };
  const audits = [];
  const service = createWikiLintService({
    readState: async () => {
      throw new Error("readState should not be called");
    },
    writeState: async () => {
      throw new Error("writeState should not be called");
    },
    readLintConfig: async () => storedConfig,
    writeLintConfig: async (next) => {
      storedConfig = next;
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail })
  });

  const result = await service.updateConfig({
    mode: "trust-ai",
    autoApplyKinds: ["clean_dirty_source", "rebuild_citations"],
    remediationEnabled: true,
    remediationAutoApply: true
  });

  assert.equal(result.ok, true);
  assert.equal(storedConfig.mode, "trust-ai");
  assert.deepEqual(storedConfig.autoApplyKinds, ["rebuild_citations"]);
  assert.equal(storedConfig.remediationEnabled, true);
  assert.equal(storedConfig.remediationAutoApply, true);
  assert.equal(audits[0].detail.remediationEnabled, true);

  await service.updateConfig({ mode: "review-first", autoApplyKinds: [] });
  assert.equal(storedConfig.remediationEnabled, false);
  assert.equal(storedConfig.remediationAutoApply, false);
});
