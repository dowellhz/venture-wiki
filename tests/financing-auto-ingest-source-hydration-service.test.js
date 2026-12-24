"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createFinancingAutoIngestSourceHydrationService
} = require("../radar-company/financing-auto-ingest-source-hydration-service.js");

test("radar source hydration exhaustion becomes an explicit evidence block", async () => {
  let writtenRadar = null;
  const candidate = exhaustedCandidate({ sourceEvidenceHydrationAttempts: 2 });
  const service = createFinancingAutoIngestSourceHydrationService({
    writeRadarState: async (radar) => { writtenRadar = radar; },
    now: fixedNow,
    appendAuditEvent: async () => {},
    searchPort: { searchCompany: async () => ({ pages: [] }) }
  });

  const result = await service.hydrateSourceEvidenceForAutoIngest({
    entries: [],
    financingRadar: { candidates: [candidate] }
  }, {
    autoIngestSourceHydrationMaxPerRun: 1,
    autoIngestSourceHydrationMaxAttempts: 3
  }, () => null);

  const exhausted = result.financingRadar.candidates[0];
  assert.equal(writtenRadar.candidates.length, 1);
  assert.equal(exhausted.sourceEvidenceHydrationAttempts, 3);
  assert.equal(exhausted.sourceEvidenceHydrationNextRetryAt, "");
  assert.equal(exhausted.autoIngestStatus, "failed");
  assert.equal(exhausted.autoIngestDisposition, "evidence-exhausted");
  assert.equal(exhausted.workflow.stage, "evidence_pending");
  assert.equal(exhausted.workflow.blockingCode, "source_evidence_exhausted");
  assert.equal(exhausted.workflow.nextAction, "await_new_evidence");
});

test("radar source hydration reconciles historical exhausted candidates without fetching again", async () => {
  let fetches = 0;
  const service = createFinancingAutoIngestSourceHydrationService({
    writeRadarState: async () => {},
    now: fixedNow,
    appendAuditEvent: async () => {},
    searchPort: {
      searchCompany: async () => {
          fetches += 1;
          return { pages: [] };
      }
    }
  });
  const result = await service.hydrateSourceEvidenceForAutoIngest({
    entries: [],
    financingRadar: { candidates: [exhaustedCandidate()] }
  }, { autoIngestSourceHydrationMaxAttempts: 3 }, () => null);

  const candidate = result.financingRadar.candidates[0];
  assert.equal(fetches, 0);
  assert.equal(candidate.autoIngestDisposition, "evidence-exhausted");
  assert.equal(candidate.workflow.blockingCode, "source_evidence_exhausted");
});

test("radar source hydration releases durable candidate work without rewriting the full radar array", async () => {
  const released = [];
  const candidate = exhaustedCandidate({ id: "candidate_1" });
  const claim = {
    candidate,
    work: { candidateKey: "candidate_1", version: 1, leaseId: "lease_1" }
  };
  const service = createFinancingAutoIngestSourceHydrationService({
    writeRadarState: async () => assert.fail("durable work must not rewrite the full radar array"),
    now: fixedNow,
    appendAuditEvent: async () => {},
    searchPort: { searchCompany: async () => assert.fail("exhausted evidence must not fetch again") },
    workCoordinator: {
      claimCandidate: async (_candidate, purpose) => {
        assert.equal(purpose, "hydrate_evidence");
        return { ok: true, claimed: true, durable: true, claim };
      },
      checkpointCandidate: async (activeClaim, checkpoint) => {
        assert.equal(checkpoint.step, "reconciling_evidence_exhaustion");
        return { ok: true, durable: true, claim: activeClaim };
      },
      releaseCandidate: async (_claim, input) => {
        released.push(input);
        return {
          ok: true,
          durable: true,
          claim: { ...claim, candidate: { ...candidate, ...input.candidatePatch } }
        };
      }
    }
  });

  const result = await service.hydrateSourceEvidenceForAutoIngest({
    entries: [],
    financingRadar: { candidates: [candidate] }
  }, { autoIngestSourceHydrationMaxAttempts: 3 }, () => null);

  assert.equal(released.length, 1);
  assert.equal(released[0].outcome, "evidence_exhausted");
  assert.equal(released[0].candidatePatch.workflow.blockingCode, "source_evidence_exhausted");
  assert.equal(result.financingRadar.candidates[0].autoIngestDisposition, "evidence-exhausted");
});

function exhaustedCandidate(overrides = {}) {
  return {
    companyName: "历史候选",
    sourceUrl: "https://rss.example/history",
    sourceText: "历史候选完成A轮数千万元融资。",
    round: "A轮",
    amount: "数千万元",
    investors: "测试资本",
    sourceEvidenceHydrationStatus: "failed",
    sourceEvidenceHydrationAttempts: 3,
    sourceEvidenceHydrationError: "历史补证失败",
    ...overrides
  };
}

function fixedNow() {
  return new Date("2026-08-01T08:00:00.000Z");
}
