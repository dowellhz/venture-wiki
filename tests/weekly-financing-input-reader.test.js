"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresWeeklyFinancingInputReader } = require("../weekly-financing/weekly-financing-input-reader.js");

test("weekly input hydrates only company-linked sources in bounded batches without reading application state", async () => {
  const sourceIds = Array.from({ length: 205 }, (_, i) => `s${i}`);
  const batches = [];
  const store = {
    readState: async () => { throw new Error("full state must not be loaded"); },
    readEntriesByType: async type => { assert.equal(type, "公司"); return [{ id: "c", sourceIds: [...sourceIds, "s0"] }]; },
    readFinancingRadarState: async () => ({ candidates: [{ id: "cn" }] }),
    readUsCompanyRadarState: async () => ({ candidates: [{ id: "us" }] }),
    readUsCompanyRecords: async () => [{ id: "company-us" }],
    readSourcesByIds: async ids => { batches.push(ids); return ids.map(id => ({ id })); }
  };
  const result = await createPostgresWeeklyFinancingInputReader({ store }).read();
  assert.deepEqual(batches.map(x => x.length), [100, 100, 5]);
  assert.deepEqual(result.sources.map(x => x.id), sourceIds);
  assert.equal(result.financingRadar.candidates[0].id, "cn");
  assert.equal(result.usCompanies[0].id, "company-us");
});

test("weekly input keeps snapshot reads sequential for the reporting worker small pool", async () => {
  let active = 0;
  let maxActive = 0;
  const calls = [];
  const read = (name, value) => async () => {
    calls.push(name);
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setImmediate(resolve));
    active -= 1;
    return value;
  };
  const store = {
    readEntriesByType: async (type) => {
      assert.equal(type, "公司");
      return read("entries", [])();
    },
    readFinancingRadarState: read("cn-radar", { candidates: [] }),
    readUsCompanyRadarState: read("overseas-radar", { candidates: [] }),
    readUsCompanyRecords: read("overseas-companies", []),
    readSourcesByIds: async () => []
  };

  await createPostgresWeeklyFinancingInputReader({ store }).read();

  assert.equal(maxActive, 1);
  assert.deepEqual(calls, ["entries", "cn-radar", "overseas-radar", "overseas-companies"]);
});
