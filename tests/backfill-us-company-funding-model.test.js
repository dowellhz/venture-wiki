"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { backfillCompany, parseArgs, selectRecords } = require("../scripts/backfill-us-company-funding-model.js");

test("funding model backfill is dry-run by default and filters records", () => {
  assert.deepEqual(parseArgs(["--id", "us_2", "--limit", "1"]), {
    execute: false,
    failOnDrift: false,
    ids: ["us_2"],
    limit: 1,
    expectedCommit: ""
  });
  assert.equal(parseArgs(["--execute", "--expected-commit", "a".repeat(40)]).expectedCommit, "a".repeat(40));
  assert.deepEqual(selectRecords([{ id: "us_1" }, { id: "us_2" }], { ids: ["us_2"], limit: 1 }), [{ id: "us_2" }]);
});

test("funding model backfill writes record and canonical bundle when executed", async () => {
  const calls = [];
  const company = {
    id: "us_quaise",
    title: "Quaise Energy",
    fundingEvents: [{ date: "2026-07-07", round: "Series B", amount: "$134M", investors: "Prelude Ventures, JERA" }]
  };
  const result = await backfillCompany(company, {
    execute: true,
    store: {
      upsertUsCompanyRecord: async (record) => { calls.push(["record", record.id]); return { ok: true }; },
      replaceUsCompanyFundingBundle: async (id, bundle) => { calls.push(["bundle", id, bundle.canonicalEvents.length]); return { ok: true }; }
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.canonicalEvents, 1);
  assert.equal(result.sourceMode, "structured");
  assert.deepEqual(calls, [["record", "us_quaise"], ["bundle", "us_quaise", 1]]);
});

test("funding model verifier rejects legacy-only financing after v3 cutover", async () => {
  const calls = [];
  await assert.rejects(() => backfillCompany({
    id: "us_legacy",
    title: "Legacy AI",
    sections: { 本轮融资: "公司近期完成一笔融资，但轮次与金额格式尚待核验。" }
  }, {
    execute: true,
    store: {
      upsertUsCompanyRecord: async () => { calls.push("record"); return { ok: true }; },
      replaceUsCompanyFundingBundle: async () => { calls.push("bundle"); return { ok: true }; }
    }
  }), (error) => error.code === "US_FUNDING_SCHEMA_UNSUPPORTED");
  assert.deepEqual(calls, []);
});
