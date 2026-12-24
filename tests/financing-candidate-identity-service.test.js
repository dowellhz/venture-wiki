"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createFinancingCandidateIdentityService,
  hasExplicitAliasPair
} = require("../radar-company/financing-candidate-identity-service.js");
const { inspectCandidateSubjectConsistency } = require("../radar-company/auto-ingest-utils.js");

test("explicit alias pair only accepts direct paired names", () => {
  assert.equal(hasExplicitAliasPair("可信物理智能企业 Xspark AI（无界智航）完成融资。", "Xspark AI", "无界智航"), true);
  assert.equal(hasExplicitAliasPair("Xspark AI 完成融资。另一家公司无界智航提供数据服务。", "Xspark AI", "无界智航"), false);
});

test("candidate identity service requires two different supporting hosts", async () => {
  const service = createFinancingCandidateIdentityService({
    searchPort: {
      searchCompany: async () => ({
          pages: [
            {
              url: "https://news-a.example/one",
              title: "Xspark AI（无界智航）完成融资",
              rawText: "可信物理智能企业 Xspark AI（无界智航）完成融资。"
            },
            {
              url: "https://news-b.example/two",
              title: "无界智航融资",
              rawText: "Xspark AI（无界智航）是一家机器人数据基础设施公司。"
            }
          ]
      })
    },
    now: () => new Date("2026-07-18T06:00:00.000Z")
  });

  const result = await service.prepareCandidate({
    companyName: "Xspark AI",
    summary: "无界智航是一家机器人数据基础设施公司。",
    sourceUrl: "https://itjuzi.example/event"
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.candidate.aliases, ["无界智航"]);
  assert.equal(result.candidate.identityResolution.evidence.length, 2);
  assert.deepEqual(inspectCandidateSubjectConsistency(result.candidate), {
    ok: true,
    subject: "无界智航"
  });
});

test("candidate identity service rejects duplicate-host evidence", async () => {
  const service = createFinancingCandidateIdentityService({
    searchPort: {
      searchCompany: async () => ({
          pages: [
            { url: "https://news.example/one", rawText: "Xspark AI（无界智航）完成融资。" },
            { url: "https://news.example/two", rawText: "Xspark AI（无界智航）是一家公司。" }
          ]
      })
    }
  });

  const result = await service.prepareCandidate({
    companyName: "Xspark AI",
    summary: "无界智航是一家机器人数据基础设施公司。"
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /当前 1 个/);
});

test("subject consistency does not trust a forged duplicate-host identity resolution", () => {
  const result = inspectCandidateSubjectConsistency({
    companyName: "Xspark AI",
    aliases: ["无界智航"],
    summary: "无界智航是一家机器人数据基础设施公司。",
    identityResolutionStatus: "verified",
    identityResolution: {
      method: "explicit-alias-pair",
      subject: "无界智航",
      evidence: [
        { host: "news.example", url: "https://news.example/one" },
        { host: "news.example", url: "https://news.example/two" }
      ]
    }
  });

  assert.equal(result.ok, false);
  assert.equal(result.subject, "无界智航");
});

test("candidate identity verification retains exhausted attempts and saves repaired evidence", async () => {
  let persisted;
  const candidate = {
    companyName: "Xspark AI",
    summary: "无界智航是一家机器人数据基础设施公司。",
    sourceUrl: "https://itjuzi.example/event",
    autoIngestStatus: "failed",
    autoIngestDisposition: "final",
    autoIngestError: "融资雷达候选主体不一致：候选公司「Xspark AI」与新闻主体「无界智航」不一致，请人工核验。",
    autoIngestAttempts: 3,
    identityResolutionAttempts: 2,
    autoIngestTaskId: "stable-task",
    autoIngestDraftId: "retained-draft"
  };
  const service = createFinancingCandidateIdentityService({
    searchPort: {
      searchCompany: async () => ({
          pages: [
            { url: "https://news-a.example/one", rawText: "Xspark AI（无界智航）完成融资。" },
            { url: "https://news-b.example/two", rawText: "无界智航（Xspark AI）提供机器人数据服务。" }
          ]
      })
    },
    writeRadarState: async (radar) => {
      persisted = radar;
    },
    now: () => new Date("2026-07-18T09:00:00.000Z")
  });

  const next = await service.repairFailedCandidates({
    financingRadar: { candidates: [candidate] }
  });

  const [repaired] = next.financingRadar.candidates;
  assert.equal(repaired.identityResolutionStatus, "verified");
  assert.deepEqual(repaired.aliases, ["无界智航"]);
  assert.equal(repaired.autoIngestStatus, "failed");
  assert.equal(repaired.autoIngestDisposition, "budget-waiting");
  assert.equal(repaired.autoIngestAttempts, 3);
  assert.equal(repaired.identityResolutionAttempts, 2);
  assert.equal(repaired.autoIngestTaskId, "stable-task");
  assert.equal(repaired.autoIngestDraftId, "retained-draft");
  assert.equal(repaired.workflow.blockingCode, "RADAR_ATTEMPT_BUDGET_EXHAUSTED");
  assert.equal(persisted.candidates[0].identityResolution.evidence.length, 2);
  const withinBudget = await service.repairFailedCandidates({ financingRadar: { candidates: [candidate] } }, { autoIngestMaxAttempts: 4 });
  assert.equal(withinBudget.financingRadar.candidates[0].autoIngestStatus, "");
  assert.equal(withinBudget.financingRadar.candidates[0].autoIngestAttempts, 3);
  assert.equal(withinBudget.financingRadar.candidates[0].workflow.stage, "discovered");
});

test("candidate identity service does not reopen a manually archived mismatch", async () => {
  let searched = false;
  const candidate = {
    companyName: "Xspark AI",
    summary: "无界智航是一家机器人数据基础设施公司。",
    autoIngestStatus: "failed",
    autoIngestError: "融资雷达候选主体不一致",
    status: "已归档",
    archivedAt: "2026-07-18T09:00:00.000Z",
    archiveReason: "manual"
  };
  const service = createFinancingCandidateIdentityService({
    searchPort: {
      searchCompany: async () => {
      searched = true;
      return {};
      }
    },
    writeRadarState: async () => assert.fail("archived candidate must not be persisted")
  });

  const state = { financingRadar: { candidates: [candidate] } };
  const next = await service.repairFailedCandidates(state);

  assert.equal(next, state);
  assert.equal(searched, false);
});

test("candidate identity service stops automatic work after the identity retry budget", async () => {
  let searched = false;
  const candidate = {
    companyName: "Xspark AI",
    summary: "无界智航是一家机器人数据基础设施公司。",
    autoIngestStatus: "failed",
    autoIngestError: "融资雷达候选主体不一致",
    identityResolutionAttempts: 3,
    identityResolutionNextRetryAt: "2026-07-18T08:00:00.000Z"
  };
  const service = createFinancingCandidateIdentityService({
    searchPort: { searchCompany: async () => { searched = true; return { pages: [] }; } },
    writeRadarState: async () => assert.fail("exhausted candidate must not be persisted again"),
    now: () => new Date("2026-07-18T09:00:00.000Z")
  });

  const state = { financingRadar: { candidates: [candidate] } };
  assert.equal(await service.repairFailedCandidates(state), state);
  assert.equal(searched, false);
});

test("candidate identity service marks the final failed attempt exhausted and clears retry time", async () => {
  let persisted;
  const candidate = {
    companyName: "Xspark AI",
    summary: "无界智航是一家机器人数据基础设施公司。",
    autoIngestStatus: "failed",
    autoIngestError: "融资雷达候选主体不一致",
    identityResolutionAttempts: 2
  };
  const service = createFinancingCandidateIdentityService({
    searchPort: { searchCompany: async () => ({ pages: [] }) },
    writeRadarState: async (radar) => { persisted = radar; },
    now: () => new Date("2026-07-18T09:00:00.000Z")
  });

  const next = await service.repairFailedCandidates({ financingRadar: { candidates: [candidate] } });
  const exhausted = next.financingRadar.candidates[0];
  assert.equal(exhausted.identityResolutionStatus, "exhausted");
  assert.equal(exhausted.identityResolutionAttempts, 3);
  assert.equal(exhausted.identityResolutionNextRetryAt, "");
  assert.match(exhausted.identityResolutionError, /达到 3\/3 次上限/);
  assert.equal(persisted.candidates[0].identityResolutionStatus, "exhausted");
});
