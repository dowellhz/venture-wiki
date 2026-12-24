"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createFinancingRadarRunner } = require("../radar-company/financing-radar-runner.js");

test("financing radar runner rejects invalid company candidates before storing", async () => {
  let writtenRadar = null;
  const audits = [];
  const context = { job: { id: "persisted-scan" }, modelCallBudget: {} };
  const runner = createFinancingRadarRunner({
    runLock: { acquire: async () => async () => {} },
    candidateDiscoveryService: {
      discoverFinancingCandidates: async (_config, received) => { assert.equal(received, context); return [
        {
          id: "candidate_valid",
          companyName: "第六镜科技",
          sourceUrl: "https://example.com/valid",
          companyIngestValidation: { ok: true },
          companyNameQuality: { quality: "repaired" }
        },
        {
          id: "candidate_invalid",
          companyName: "第六镜科技以自主",
          sourceUrl: "https://example.com/invalid",
          companyIngestValidation: {
            ok: false,
            issues: [{ code: "company-name-description-fragment" }]
          },
          companyNameQuality: { quality: "needs_ai" }
        }
      ]; }
    },
    autoIngestRunner: {
      cleanupStaleAutoIngestRuns: async () => {},
      autoIngestFinancingCandidates: async () => {}
    },
    radarStateAccess: {
      readReconciledState: async () => ({
        entries: [],
        financingRadar: { candidates: [], runs: [] }
      }),
      writeRadarScan: async (_state, radar) => {
        writtenRadar = radar;
      }
    },
    stateStore: {
      appendAuditEvent: async (type, detail) => audits.push({ type, detail })
    }
  });

  await runner.runOnce("test", {
    lookbackDays: 7,
    maxCandidates: 10,
    autoIngestEnabled: false
  }, context);

  assert.equal(writtenRadar.runs[0].id, "financing_radar_run:persisted-scan");
  assert.deepEqual(writtenRadar.candidates.map((item) => item.companyName), ["第六镜科技"]);
  assert.equal(audits.find((event) => event.type === "financing.radar.run").detail.rejected, 1);
});

test("financing radar runner retains an existing-company funding event for automatic update", async () => {
  let writtenRadar = null;
  const runner = createFinancingRadarRunner({
    runLock: { acquire: async () => async () => {} },
    candidateDiscoveryService: {
      discoverFinancingCandidates: async () => [{
        id: "candidate_existing",
        companyName: "星河智能",
        sourceUrl: "https://example.com/funding",
        companyIngestValidation: { ok: true }
      }]
    },
    autoIngestRunner: {
      cleanupStaleAutoIngestRuns: async () => {},
      autoIngestFinancingCandidates: async () => {}
    },
    radarStateAccess: {
      readReconciledState: async () => ({
        entries: [{ id: "entry_1", type: "公司", title: "星河智能" }],
        financingRadar: { candidates: [], runs: [] }
      }),
      writeRadarScan: async (_state, radar) => {
        writtenRadar = radar;
      }
    },
    stateStore: { appendAuditEvent: async () => {} }
  });

  await runner.runOnce("test", {
    lookbackDays: 7,
    maxCandidates: 10,
    historyMaxCandidates: 20,
    autoIngestEnabled: false
  });

  assert.equal(writtenRadar.candidates.length, 1);
  assert.equal(writtenRadar.candidates[0].entryId, "entry_1");
  assert.equal(writtenRadar.candidates[0].status, "已存在，待更新融资历史");
  assert.equal(writtenRadar.candidates[0].workflow.outcome, "pending");
});

test("scan ownership conflicts are explicit failures rather than successful empty scans", async () => {
  const runner = createFinancingRadarRunner({
    runLock: { acquire: async () => null },
    candidateDiscoveryService: { discoverFinancingCandidates: async () => assert.fail("lock not owned") }
  });
  await assert.rejects(runner.runOnce("interval", {}), { code: "RADAR_SCAN_BUSY" });
});

test("scan saves discovery before projection and resumes without repeating model discovery", async () => {
  let saved;
  let discoveries = 0;
  let projections = 0;
  const checkpoint = { restore: () => saved, save: async artifact => { saved = structuredClone(artifact); } };
  const runner = createFinancingRadarRunner({
    runLock: { acquire: async () => async () => {} },
    candidateDiscoveryService: { discoverFinancingCandidates: async () => { discoveries++; return [{ companyName: "示例公司" }]; } },
    autoIngestRunner: { cleanupStaleAutoIngestRuns: async () => {} },
    radarStateAccess: {
      readReconciledState: async () => ({ financingRadar: { candidates: [], runs: [] } }),
      writeRadarScan: async () => {
        projections++; assert.equal(saved.candidates[0].companyName, "示例公司");
        if (projections === 1) throw new Error("projection unavailable");
      }
    }
  });
  const context = { job: { id: "scan" }, scanCheckpoint: checkpoint };
  await assert.rejects(runner.runOnce("interval", {}, context), /projection unavailable/);
  assert.equal((await runner.runOnce("resume", {}, context)).runId, "financing_radar_run:scan");
  assert.equal(discoveries, 1);
  assert.equal(projections, 2);
});

test("partial discovery saves usable candidates and failure evidence without claiming scan success", async () => {
  let saved;
  let persisted;
  let ingested = false;
  const failures = [{ stage: "search", code: "MODEL_BUDGET_EXHAUSTED", message: "exhausted" }];
  const runner = createFinancingRadarRunner({
    runLock: { acquire: async () => async () => {} },
    candidateDiscoveryService: { discoverFinancingScan: async () => ({ ok: false, code: "RADAR_SCAN_PARTIAL", error: "partial",
      candidates: [{ companyName: "可用公司" }], outcome: "partial", failures }) },
    autoIngestRunner: { cleanupStaleAutoIngestRuns: async () => {}, autoIngestFinancingCandidates: async () => { ingested = true; } },
    radarStateAccess: { readReconciledState: async () => ({ financingRadar: { candidates: [], runs: [] } }),
      writeRadarScan: async (_state, value) => { persisted = value; } }
  });
  const result = await runner.runOnce("interval", { autoIngestEnabled: true }, {
    job: { id: "scan", leaseId: "lease", checkpoint: { scanExecution: { attempts: 2 } } },
    scanCheckpoint: { restore: () => null, save: async artifact => { saved = artifact; } }
  });
  assert.equal(result.ok, false);
  assert.equal(result.found, 1);
  assert.equal(saved.discovery.outcome, "partial");
  assert.deepEqual(saved.discovery.failures, failures);
  assert.equal(persisted.candidates.length, 1);
  assert.equal(persisted.runs[0].status, "failed");
  assert.equal(persisted.runs[0].executionAttempt, 2);
  assert.equal(persisted.runs[0].code, "RADAR_SCAN_PARTIAL");
  assert.equal(persisted.runs[0].error, "partial");
  assert.equal(persisted.runs[0].discoveryOutcome, "partial");
  assert.equal(ingested, true);
});

test("successful scans retain provider warnings in checkpoint, run and job result", async () => {
  const warnings = [{ stage: "search", code: "SEARCH_PROVIDER_FAILED", recoveredBy: ["Fallback"] }];
  let artifact;
  let run;
  const runner = createFinancingRadarRunner({
    runLock: { acquire: async () => async () => {} },
    candidateDiscoveryService: { discoverFinancingScan: async () => ({ ok: true, candidates: [], outcome: "empty", warnings }) },
    autoIngestRunner: { cleanupStaleAutoIngestRuns: async () => {} },
    radarStateAccess: { readReconciledState: async () => ({}), writeRadarScan: async (_state, radar) => { run = radar.runs[0]; } }
  });
  const result = await runner.runOnce("interval", {}, { scanCheckpoint: {
    restore: () => null, save: async value => { artifact = value; }
  } });
  assert.equal(result.ok, true);
  assert.equal(run.status, "succeeded");
  assert.deepEqual(run.warnings, warnings);
  assert.deepEqual(artifact.discovery.warnings, warnings);
  assert.deepEqual(result.warnings, warnings);
});
