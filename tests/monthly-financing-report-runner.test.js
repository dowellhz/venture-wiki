"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("monthly financing report runner requires injected owner dependencies", async () => {
  const { createMonthlyFinancingReportRunner } = await import(
    "../financing-trends/monthly-financing-report-runner.mjs"
  );

  assert.throws(() => createMonthlyFinancingReportRunner(), /rootDir required/);
  assert.throws(() => createMonthlyFinancingReportRunner({
    rootDir: "/repo",
    store: {},
    appendAuditEvent: async () => {},
    structuredJsonModelService: {},
    openDeepResearchClient: {},
    getModelConfig: null
  }), /getModelConfig/);

  const runner = createMonthlyFinancingReportRunner({
    rootDir: "/repo",
    store: {
      readEntriesByType: async () => [],
      readSourcesByIds: async () => [],
      readFinancingRadarState: async () => ({}),
      readUsCompanyRadarState: async () => ({}),
      readUsCompanyRecords: async () => []
    },
    appendAuditEvent: async () => {},
    structuredJsonModelService: {},
    openDeepResearchClient: {},
    getModelConfig: () => ({ model: "test" })
  });
  assert.equal(typeof runner.run, "function");
});
