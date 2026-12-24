"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createFinancingOverseasDuplicateGuardService,
  findStrongOverseasCompanyMatch,
  normalizeFundingRound,
  normalizeUsdAmount
} = require("../radar-company/financing-overseas-duplicate-guard-service.js");

test("overseas duplicate guard normalizes Chinese and English USD financing signatures", () => {
  assert.equal(normalizeUsdAmount("770万美元"), 7_700_000);
  assert.equal(normalizeUsdAmount("1.5亿美元"), 150_000_000);
  assert.equal(normalizeUsdAmount("US$7.7 million"), 7_700_000);
  assert.equal(normalizeUsdAmount("$150M"), 150_000_000);
  assert.equal(normalizeUsdAmount("1亿元人民币"), 0);
  assert.equal(normalizeFundingRound("B轮"), "series_b");
  assert.equal(normalizeFundingRound("Series B"), "series_b");
});

test("overseas duplicate guard requires a strong funding signature rather than name alone", () => {
  const company = {
    id: "us_windborne",
    title: "WindBorne Systems",
    nameEn: "WindBorne Systems",
    fundingAmount: "$37 million",
    fundingRound: "Series B",
    fundingDate: "2026-08-05"
  };
  const strong = findStrongOverseasCompanyMatch({
    companyName: "WindBorne",
    amount: "3700万美元",
    round: "B轮",
    financingDate: "2026-08-06"
  }, [company]);
  const nameOnly = findStrongOverseasCompanyMatch({ companyName: "WindBorne" }, [company]);
  const wrongRound = findStrongOverseasCompanyMatch({
    companyName: "WindBorne",
    amount: "3700万美元",
    round: "C轮"
  }, [company]);

  assert.equal(strong.company.id, "us_windborne");
  assert.equal(strong.basis, "name_funding_amount_round");
  assert.equal(nameOnly, null);
  assert.equal(wrongRound, null);
});

test("overseas duplicate guard supports a dot-ai alias when the financing amount agrees", () => {
  const match = findStrongOverseasCompanyMatch({
    companyName: "Horizon3.ai",
    amount: "2.5亿美元",
    round: "融资"
  }, [{
    id: "us_horizon3",
    title: "Horizon3",
    fundingAmount: "$250M",
    fundingRound: "Series E"
  }]);

  assert.equal(match.company.id, "us_horizon3");
  assert.equal(match.basis, "name_funding_amount");
});

test("overseas duplicate guard archives only a unique strong match and retains its draft", async () => {
  const writes = [];
  const audits = [];
  const candidate = {
    id: "candidate_beex",
    companyName: "BeeX",
    amount: "770万美元",
    round: "A轮",
    financingDate: "2026-08-06",
    autoIngestStatus: "failed",
    autoIngestDisposition: "final",
    autoIngestDraftId: "draft_beex"
  };
  const unrelated = { companyName: "Unrelated", autoIngestJobId: "another-job" };
  const state = { financingRadar: { candidates: [candidate, unrelated] } };
  const service = createFinancingOverseasDuplicateGuardService({
    readUsCompanyRecords: async () => [{
      id: "us_beex",
      title: "BeeX",
      fundingAmount: "US$7.7 million",
      fundingRound: "Series A",
      fundingDate: "2026-08-05"
    }],
    persistCandidate: async (candidate, patch) => { writes.push({ candidate, patch }); return { ...candidate, ...patch }; },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: () => new Date("2026-08-09T12:00:00.000Z")
  });

  const result = await service.archiveExistingOverseasCompanies(state);
  const archived = result.financingRadar.candidates[0];

  assert.equal(archived.status, "已归档");
  assert.equal(archived.autoIngestStatus, "suppressed");
  assert.equal(archived.autoIngestDraftId, "draft_beex");
  assert.equal(archived.linkedUsCompanyId, "us_beex");
  assert.equal(archived.workflow.stage, "archived");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].candidate, candidate);
  assert.equal(result.financingRadar.candidates[1], unrelated);
  assert.equal(audits[0].type, "financing.radar.auto_ingest.existing_overseas_company");
});

test("overseas duplicate guard leaves ambiguous strong matches for entity review", () => {
  const candidate = { companyName: "EON", amount: "$10M", round: "A轮" };
  const companies = ["us_eon_1", "us_eon_2"].map((id) => ({
    id,
    title: "EON",
    fundingAmount: "$10M",
    fundingRound: "Series A"
  }));

  assert.equal(findStrongOverseasCompanyMatch(candidate, companies), null);
});
