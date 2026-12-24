const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyRadarAdminService } = require("../us-company/admin-service.js");

function createPassthroughComplexProfileService() {
  return {
    enhanceCandidateProfile: async (candidate) => ({
      ...candidate,
      sections: {
        ...(candidate.sections || {}),
        公司简介: candidate.sections?.公司简介 || candidate.oneLinerZh || candidate.descriptionZh || `${candidate.nameEn || candidate.companyName || "US 公司"} 复杂详情。`
      }
    })
  };
}

function createAtomicPostgresStore(nativeWrites = []) {
  return {
    ...require("./helpers/durable-pipeline-store.js").createDurablePipelineStore(),
    commitUsCompanyPublish: async ({ company, sources, versions }) => {
      nativeWrites.push(["company", company.id, company.title]);
      nativeWrites.push(["support", company.id, sources.length, versions.length]);
      return { ok: true, companyId: company.id, sources: sources.length, versions: versions.length };
    },
    readUsCompanyRecords: async () => []
  };
}
test("admin config save immediately processes existing candidates when automation is enabled", async () => {
  const nativeWrites = [];
  let savedState = {
    usCompanyRadar: {
      config: { enabled: "0", autoEnrichEnabled: "0", autoPublishEnabled: "0" },
      candidates: [{
        id: "candidate_1",
        nameEn: "Acme AI",
        status: "discovered",
        confidence: 0.6
      }],
      runs: []
    }
  };
  const service = createUsCompanyRadarAdminService({
    readState: async () => savedState,
    writeState: async (next) => {
      savedState = next;
    },
    appendAuditEvent: async () => {},
    profileService: createPassthroughComplexProfileService(),
    postgresWikiStore: createAtomicPostgresStore(nativeWrites),
    enrichmentService: {
      enrichCandidate: async (candidate) => ({
        ...candidate,
        status: "auto_publish_ready",
        enrichmentStatus: "succeeded",
        confidence: 0.91,
        website: "https://acmeai.com",
        fundingAmount: "$12M",
        fundingRound: "seed",
        oneLinerEn: "Acme AI is an AI software platform.",
        sourceUrls: ["https://acmeai.com", "https://example.com/acme"],
        enrichmentSummary: { sourceCount: 2, strongSources: 1 }
      })
    }
  });
  const result = await service.saveConfig({
    actor: "test",
    usCompanyRadar: {
      enabled: "1",
      autoEnrichEnabled: "1",
      autoPublishEnabled: "1",
      maxEnrichments: "1"
    }
  });
  const candidate = result.candidates.find((item) => item.id === "candidate_1");
  assert.equal(candidate.enrichmentStatus, "succeeded");
  assert.equal(candidate.ingestStatus, "completed");
  assert.equal(candidate.publishedUsCompanyId, "candidate_1");
  assert.equal(nativeWrites.length, 2);
});

test("pending enrichment persists a running lease before calling the provider", async () => {
  const writes = [];
  let savedState = {
    usCompanyRadar: {
      config: { enabled: "1", autoEnrichEnabled: "1", maxEnrichmentAttempts: "2" },
      candidates: [{ id: "candidate_lease", nameEn: "Lease AI", status: "discovered" }],
      runs: []
    }
  };
  const service = createUsCompanyRadarAdminService({
    readState: async () => savedState,
    writeState: async (next) => {
      writes.push(next);
      savedState = next;
    },
    appendAuditEvent: async () => {},
    postgresWikiStore: { readUsCompanyRecords: async () => [] },
    enrichmentService: {
      enrichCandidate: async (candidate) => {
        assert.equal(writes.at(-1).usCompanyRadar.candidates[0].enrichmentStatus, "running");
        assert.equal(candidate.enrichmentAttempts, 1);
        assert.ok(candidate.enrichmentStartedAt);
        assert.ok(candidate.enrichmentRunId);
        return {
          ...candidate,
          status: "enriched",
          enrichmentStatus: "succeeded",
          positioningAssessment: { kind: "insufficient_evidence" },
          automationDecision: { action: "hold", missing: ["公司定位缺少来源证据"] }
        };
      }
    }
  });

  const result = await service.runAction({ action: "enrich-pending", limit: 1, actor: "test" });
  const candidate = result.candidates.find((item) => item.id === "candidate_lease");
  assert.equal(candidate.enrichmentStatus, "succeeded");
  assert.equal(candidate.enrichmentSchemaVersion, 2);
  assert.equal(candidate.enrichmentRunId, "");
});

test("admin status resets stale running enrichment candidates", async () => {
  const writes = [];
  const auditEvents = [];
  let savedState = {
    usCompanyRadar: {
      config: { enabled: "1", autoEnrichEnabled: "1" },
      candidates: [{
        id: "candidate_stale",
        nameEn: "Stale AI",
        status: "discovered",
        enrichmentStatus: "running",
        updatedAt: "2000-01-01T00:00:00.000Z"
      }],
      runs: []
    }
  };
  const service = createUsCompanyRadarAdminService({
    readState: async () => savedState,
    writeState: async (next) => {
      writes.push(next);
      savedState = next;
    },
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    postgresWikiStore: {
      readUsCompanyRecords: async () => []
    }
  });

  const result = await service.getStatus();
  const candidate = result.candidates.find((item) => item.id === "candidate_stale");

  assert.equal(candidate.enrichmentStatus, "failed");
  assert.match(candidate.enrichmentError, /超过本次时间预算/);
  assert.equal(candidate.status, "enrichment_pending");
  assert.equal(writes.length, 1);
  assert.equal(auditEvents.some((event) => event.type === "us_company.radar.reset_stuck"), true);
});

test("admin status marks stale missing ingest jobs failed", async () => {
  let savedState = {
    usCompanyRadar: {
      config: { enabled: "1" },
      candidates: [{
        id: "candidate_missing_job",
        nameEn: "Missing Job AI",
        status: "auto_publish_ready",
        ingestStatus: "running",
        ingestJobId: "job_missing",
        updatedAt: "2000-01-01T00:00:00.000Z"
      }],
      runs: []
    }
  };
  const service = createUsCompanyRadarAdminService({
    readState: async () => savedState,
    writeState: async (next) => {
      savedState = next;
    },
    appendAuditEvent: async () => {},
    readIngestJob: async () => null,
    postgresWikiStore: {
      readUsCompanyRecords: async () => []
    }
  });

  const result = await service.getStatus();
  const candidate = result.candidates.find((item) => item.id === "candidate_missing_job");

  assert.equal(candidate.ingestStatus, "failed");
  assert.match(candidate.ingestError, /任务丢失/);
});

test("admin automation does not enqueue duplicate active ingest jobs", async () => {
  const enqueued = [];
  let savedState = {
    usCompanyRadar: {
      config: {
        autoPublishEnabled: "1"
      },
      candidates: [{
        id: "candidate_1",
        nameEn: "Acme AI",
        status: "auto_publish_ready",
        ingestStatus: "queued",
        ingestJobId: "job_existing"
      }],
      runs: []
    }
  };
  const service = createUsCompanyRadarAdminService({
    readState: async () => savedState,
    writeState: async (next) => {
      savedState = next;
    },
    appendAuditEvent: async () => {},
    enqueuePersistedJob: async (jobId, metadata) => {
      enqueued.push({ jobId, metadata });
      return { ok: true, status: "queued", jobId };
    },
    discoveryService: {
      discover: async () => ({ candidates: [], sourceResults: [] })
    }
  });
  const result = await service.runManualScan({ actor: "test" });
  assert.equal(result.latestRun.autoPublished, 0);
  assert.equal(enqueued.length, 1);
  assert.equal(enqueued[0].metadata.type, "us-company-radar-processing");
  assert.equal(result.candidates[0].ingestJobId, "job_existing");
});
