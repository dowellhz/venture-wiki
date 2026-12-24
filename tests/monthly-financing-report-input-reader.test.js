"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createMonthlyFinancingReportInputReader
} = require("../financing-trends/monthly-financing-report-input-reader.js");

test("monthly financing input reader uses targeted repositories and linked sources", async () => {
  const calls = [];
  const reader = createMonthlyFinancingReportInputReader({
    repository: {
      readEntriesByType: async (type) => { calls.push(["entries", type]); return [{ id: "e1", sourceIds: ["s1", "s1"] }]; },
      readSourcesByIds: async (ids) => { calls.push(["sources", ids]); return [{ id: "s1" }]; },
      readFinancingRadarState: async () => ({ candidates: [] }),
      readUsCompanyRadarState: async () => ({ candidates: [] }),
      readUsCompanyRecords: async () => []
    }
  });
  const input = await reader.readInput();
  assert.deepEqual(input.sources, [{ id: "s1" }]);
  assert.deepEqual(calls, [["entries", "公司"], ["sources", ["s1"]]]);
});
