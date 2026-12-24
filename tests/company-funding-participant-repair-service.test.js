"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanyFundingParticipantRepairService
} = require("../company/company-funding-participant-repair-service.js");
const {
  createCompanyFundingParticipantReviewPlan
} = require("../company/company-funding-participant-review-plan.js");

test("company funding participant repair stays dry-run by default and preserves review output", async () => {
  const writes = [];
  const entry = {
    id: "revcomm",
    title: "RevComm",
    type: "公司",
    fundingEvents: [{
      round: "Series B",
      amount: "JPY 3.35B",
      investors: "first closing",
      sourceUrl: "https://example.com/revcomm"
    }]
  };
  const service = createCompanyFundingParticipantRepairService({
    readEntry: async () => entry,
    readEvidencePages: async () => [{ url: "https://example.com/revcomm", text: "source evidence" }],
    reviewCompanyFunding: async () => ({
      ok: true,
      reviews: [{
        event: {
          round: "Series B",
          amount: "JPY 3.35B",
          transactionQualifier: "first closing",
          equityInvestors: [{ name: "Growth Fund", financingRole: "equity_investor" }],
          debtProviders: [{ name: "Example Bank", financingRole: "debt_provider" }],
          sourceUrl: "https://example.com/revcomm",
          participantReviewStatus: "reviewed"
        }
      }]
    }),
    writeEntry: async (next) => {
      writes.push(next);
      return { ok: true };
    },
    now: () => "2026-07-27T09:00:00.000Z"
  });

  const result = await service.repairEntry({ entryId: entry.id });

  assert.equal(result.ok, true);
  assert.equal(result.status, "dry_run");
  assert.equal(result.written, false);
  assert.equal(writes.length, 0);
  assert.equal(result.next.canonicalFundingEvents[0].transactionQualifier, "first closing");
  assert.deepEqual(result.next.canonicalFundingEvents[0].debtProviders.map((item) => item.name), ["Example Bank"]);
});

test("company funding participant repair executes through one atomic command", async () => {
  const calls = [];
  const entry = {
    id: "company_1",
    title: "测试公司",
    type: "公司",
    fundingEvents: [{
      round: "A轮",
      investors: "Legacy Fund",
      sourceUrl: "https://example.com/a"
    }]
  };
  const service = createCompanyFundingParticipantRepairService({
    readEntry: async () => entry,
    readEvidencePages: async () => [{ url: "https://example.com/a", text: "Legacy Fund invested in the Series A." }],
    reviewCompanyFunding: async () => ({
      ok: true,
      reviews: [{
        event: {
          round: "A轮",
          equityInvestors: [{ name: "Legacy Fund", financingRole: "equity_investor" }],
          sourceUrl: "https://example.com/a",
          participantReviewStatus: "reviewed"
        }
      }]
    }),
    commitRepair: async () => {
      calls.push("commit");
      return { ok: true, versionId: "version_1" };
    }
  });

  const result = await service.repairEntry({ entryId: entry.id, execute: true });

  assert.equal(result.ok, true);
  assert.equal(result.written, true);
  assert.deepEqual(calls, ["commit"]);
});

test("company funding participant repair blocks every write while one event is unresolved", async () => {
  const calls = [];
  const entry = {
    id: "company_1",
    title: "测试公司",
    type: "公司",
    fundingEvents: [
      { id: "event_1", round: "A轮", investors: "第一次关闭" },
      { id: "event_2", round: "B轮", investors: "Growth Fund" }
    ]
  };
  const service = createCompanyFundingParticipantRepairService({
    readEntry: async () => entry,
    readEvidencePages: async () => [{ url: "https://example.com/a", text: "Funding evidence." }],
    reviewCompanyFunding: async () => ({
      ok: true,
      reviews: [{
        eventId: "event_1",
        decision: "repair",
        event: {
          id: "event_1",
          round: "A轮",
          transactionQualifier: "first closing",
          participantReviewStatus: "reviewed"
        }
      }, {
        eventId: "event_2",
        decision: "unresolved",
        event: {
          id: "event_2",
          round: "B轮",
          reviewStatus: "unresolved"
        }
      }]
    }),
    commitRepair: async () => {
      calls.push("commit");
      return { ok: true };
    }
  });

  const dryRun = await service.repairEntry({ entryId: entry.id });
  const execute = await service.repairEntry({ entryId: entry.id, execute: true });

  assert.equal(dryRun.ok, true);
  assert.equal(dryRun.status, "blocked");
  assert.match(dryRun.blockedReason, /1 个未解决事件/);
  assert.equal(execute.ok, false);
  assert.deepEqual(calls, []);
});

test("company funding participant repair executes an approved current plan without recalling the model", async () => {
  const deploymentCommit = "b".repeat(40);
  const pages = [{
    url: "https://example.com/a",
    text: "The first closing of the Series A round raised JPY 800 million."
  }];
  const entry = {
    id: "company_1",
    title: "RevComm",
    type: "公司",
    fundingEvents: [{
      round: "Series A",
      amount: "JPY 800 million",
      investors: "first closing",
      sourceUrl: "https://example.com/a"
    }]
  };
  const calls = [];
  const service = createCompanyFundingParticipantRepairService({
    readEntry: async () => entry,
    readEvidencePages: async () => pages,
    reviewCompanyFunding: async () => {
      calls.push("model");
      throw new Error("model must not be called while applying a reviewed plan");
    },
    commitRepair: async (payload) => {
      calls.push("commit");
      assert.equal(payload.entryId, entry.id);
      assert.equal(payload.source, "company_funding_participant_repair");
      return { ok: true, versionId: "version_1" };
    }
  });
  const audit = await service.auditEntry(entry);
  const reviews = [{
    eventId: audit.canonicalEvents[0].id,
    decision: "repair",
    event: {
      ...audit.canonicalEvents[0],
      investors: "",
      equityInvestors: [],
      transactionQualifier: "first closing",
      participantReviewStatus: "reviewed"
    }
  }];
  const plan = createCompanyFundingParticipantReviewPlan({
    entry,
    events: audit.canonicalEvents,
    pages,
    reviews,
    deploymentCommit
  });

  assert.equal(plan.ok, true);
  const result = await service.repairEntry({
    entryId: entry.id,
    execute: true,
    reviewPlan: plan.plan,
    deploymentCommit
  });

  assert.equal(result.ok, true);
  assert.equal(result.written, true);
  assert.deepEqual(calls, ["commit"]);
  assert.equal(result.versionId, "version_1");
});
