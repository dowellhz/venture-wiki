"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyAdminCandidateActionService } = require("../us-company/admin-candidate-action-service.js");

function createHarness({ candidates = [], writeError = null, auditError = null } = {}) {
  let radar = { config: {}, candidates, runs: [] };
  const writes = [];
  const audits = [];
  const service = createUsCompanyAdminCandidateActionService({
    readRadarState: async () => radar,
    writeRadarState: async (next) => {
      writes.push(next);
      if (writeError) throw writeError;
      radar = next;
    },
    getStatus: async () => ({ ok: true, candidates: radar.candidates }),
    audit: { record: async (type, detail) => {
      audits.push({ type, detail });
      if (auditError) throw auditError;
    } },
    postgresWikiStore: {},
    canPublishNatively: () => true,
    publishCandidateNatively: async () => ({ companyId: "unused" }),
    isCandidatePublishedToUsCompany: () => false
  });
  return { service, getRadar: () => radar, writes, audits };
}

function archivedCandidate(overrides = {}) {
  return {
    id: "candidate_cn",
    nameEn: "Example China AI",
    status: "archived_china_company",
    chinaCompanyConfidence: 0.96,
    chinaCompanyEvidenceUrls: ["https://a.example", "https://b.example"],
    archiveReason: "高置信度确认为中国公司",
    archivedAt: "2026-07-12T00:00:00.000Z",
    ...overrides
  };
}

test("China archive review rejects missing and non-archive candidates without writes", async () => {
  const missing = createHarness();
  const missingResult = await missing.service.restoreChinaCompany({ candidateId: "missing" });
  assert.equal(missingResult.ok, false);
  assert.match(missingResult.error, /未找到候选/);
  assert.equal(missing.writes.length, 0);

  const active = createHarness({ candidates: [archivedCandidate({ status: "enriched" })] });
  const activeResult = await active.service.confirmChinaCompany({ candidateId: "candidate_cn" });
  assert.equal(activeResult.ok, false);
  assert.match(activeResult.error, /不是中国公司自动归档记录/);
  assert.equal(active.writes.length, 0);
});

test("confirming a China archive keeps it archived and records reviewer evidence", async () => {
  const harness = createHarness({ candidates: [archivedCandidate()] });
  const result = await harness.service.confirmChinaCompany({ candidateId: "candidate_cn", actor: "reviewer" });
  const candidate = harness.getRadar().candidates[0];

  assert.equal(result.ok, true);
  assert.equal(result.action, "confirm-china-company");
  assert.equal(candidate.status, "archived_china_company");
  assert.equal(candidate.chinaCompanyReviewStatus, "confirmed");
  assert.equal(candidate.chinaCompanyReviewedBy, "reviewer");
  assert.equal(candidate.archiveReason, "高置信度确认为中国公司");
  assert.equal(harness.audits[0].type, "us_company.radar.china_company_confirmed");
  assert.equal(harness.audits[0].detail.previousConfidence, 0.96);
});

test("restoring a China archive clears archive metadata and becomes idempotently guarded", async () => {
  const harness = createHarness({ candidates: [archivedCandidate()] });
  const first = await harness.service.restoreChinaCompany({ candidateId: "candidate_cn", actor: "reviewer" });
  const candidate = harness.getRadar().candidates[0];
  const second = await harness.service.restoreChinaCompany({ candidateId: "candidate_cn", actor: "reviewer" });

  assert.equal(first.ok, true);
  assert.equal(candidate.status, "enriched");
  assert.equal(candidate.chinaCompanyReviewStatus, "false_positive");
  assert.equal(candidate.archiveReason, "");
  assert.equal(candidate.archivedAt, "");
  assert.equal(second.ok, false);
  assert.equal(harness.writes.length, 1);
});

test("China archive review does not audit when persistence fails", async () => {
  const error = new Error("write failed");
  const harness = createHarness({ candidates: [archivedCandidate()], writeError: error });
  await assert.rejects(harness.service.restoreChinaCompany({ candidateId: "candidate_cn" }), (received) => received === error);
  assert.equal(harness.audits.length, 0);
  assert.equal(harness.getRadar().candidates[0].status, "archived_china_company");
});

test("China archive review surfaces audit failures after durable write", async () => {
  const error = new Error("audit failed");
  const harness = createHarness({ candidates: [archivedCandidate()], auditError: error });
  await assert.rejects(harness.service.confirmChinaCompany({ candidateId: "candidate_cn" }), (received) => received === error);
  assert.equal(harness.getRadar().candidates[0].chinaCompanyReviewStatus, "confirmed");
  assert.equal(harness.writes.length, 1);
});
