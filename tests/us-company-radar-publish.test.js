const test = require("node:test");
const assert = require("node:assert/strict");
const { mergeCandidates } = require("../us-company/candidate-utils.js");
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

test("mergeCandidates normalizes published candidates with stale active status", () => {
  const stale = {
    id: "old_even",
    nameEn: "Even Realities",
    sourceUrl: "https://techcrunch.com/even-realities",
    status: "auto_publish_ready",
    publishedUsCompanyId: "us_even",
    publishedEntryTitle: "Even Realities",
    fundingAmount: "$150M"
  };

  const merged = mergeCandidates([], [stale], 10);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].status, "published_new");
  assert.equal(merged[0].ingestStatus, "completed");
  assert.equal(merged[0].publishedUsCompanyId, "us_even");
});

test("US candidate can be published into the dedicated US store", async () => {
  const nativeWrites = [];
  const controller = new AbortController();
  let profileContext;
  let savedState = {
    usCompanyRadar: {
      candidates: [{
        id: "candidate_1",
        nameEn: "Acme AI",
        status: "auto_publish_ready",
        website: "https://acmeai.com",
        oneLinerZh: "Acme AI 是一家美国创业公司。",
        fundingAmount: "$12M",
        fundingRound: "seed"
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
    profileService: { enhanceCandidateProfile: async (candidate, request) => {
      profileContext = request.context;
      return createPassthroughComplexProfileService().enhanceCandidateProfile(candidate);
    } },
    postgresWikiStore: createAtomicPostgresStore(nativeWrites)
  });
  const result = await service.runAction({ action: "create-ingest-job", candidateId: "candidate_1",
    signal: controller.signal, taskId: "manual-job" });
  assert.equal(profileContext.taskId, "manual-job");
  controller.abort();
  assert.equal(profileContext.signal.aborted, true);
  assert.equal(result.ok, true);
  assert.equal(result.candidates[0].status, "published_new");
  assert.equal(result.candidates[0].ingestStatus, "completed");
  assert.equal(result.candidates[0].publishedUsCompanyId, "candidate_1");
  assert.deepEqual(nativeWrites, [
    ["company", "candidate_1", "Acme AI"],
    ["support", "candidate_1", 1, 1]
  ]);
});

test("US candidate publish queues relation projection instead of running it inline", async () => {
  const queued = [];
  let savedState = {
    usCompanyRadar: {
      candidates: [{
        id: "candidate_relation_queue",
        nameEn: "Queue AI",
        status: "auto_publish_ready",
        sourceUrl: "https://example.com/queue-ai"
      }],
      runs: []
    }
  };
  const service = createUsCompanyRadarAdminService({
    readState: async () => savedState,
    writeState: async (next) => { savedState = next; },
    appendAuditEvent: async () => {},
    profileService: createPassthroughComplexProfileService(),
    postgresWikiStore: createAtomicPostgresStore(),
    contentRelationService: {
      enqueueUsCompany: async (companyId, options) => {
        queued.push({ companyId, options });
        return { ok: true, task: { id: "relation_task_1" } };
      },
      projectUsCompany: async () => assert.fail("publish must not run relation projection inline")
    }
  });

  const result = await service.runAction({
    action: "create-ingest-job",
    candidateId: "candidate_relation_queue",
    actor: "test"
  });

  assert.equal(result.ok, true);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].companyId, "candidate_relation_queue");
});

test("US candidate native publish stores support records", async () => {
  const nativeWrites = [];
  let savedState = {
    usCompanyRadar: {
      candidates: [{
        id: "candidate_native_1",
        nameEn: "Native AI",
        status: "auto_publish_ready",
        website: "https://native.ai",
        oneLinerZh: "Native AI 是一家美国创业公司。",
        fundingAmount: "$12M",
        fundingRound: "seed",
        sourceUrl: "https://example.com/native",
        sourceTitle: "Native AI raises seed"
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
    postgresWikiStore: createAtomicPostgresStore(nativeWrites)
  });

  const result = await service.runAction({ action: "create-ingest-job", candidateId: "candidate_native_1" });

  assert.equal(result.ok, true);
  assert.equal(result.candidates[0].status, "published_new");
  assert.equal(result.candidates[0].ingestStatus, "completed");
  assert.equal(result.candidates[0].publishedUsCompanyId, "candidate_native_1");
  assert.equal(result.candidates[0].publishedEntryId || "", "");
  assert.deepEqual(nativeWrites, [
    ["company", "candidate_native_1", "Native AI"],
    ["support", "candidate_native_1", 1, 1]
  ]);
});

test("US candidate native publish fails instead of writing simple profile when complex profile fails", async () => {
  const nativeWrites = [];
  let savedState = {
    usCompanyRadar: {
      candidates: [{
        id: "candidate_complex_timeout",
        nameEn: "Timeout AI",
        status: "auto_publish_ready",
        sourceUrl: "https://example.com/timeout"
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
    profileService: {
      enhanceCandidateProfile: async () => {
        throw new Error("complex timeout");
      }
    },
    postgresWikiStore: createAtomicPostgresStore(nativeWrites)
  });

  const result = await service.runAction({ action: "create-ingest-job", candidateId: "candidate_complex_timeout" });

  assert.equal(result.ok, false);
  assert.match(result.error, /complex timeout/);
  assert.equal(result.candidates[0].ingestStatus, "failed");
  assert.match(result.candidates[0].ingestError, /complex timeout/);
  assert.deepEqual(nativeWrites, []);
});

test("admin scan can auto-publish ready candidates into dedicated US store", async () => {
  const nativeWrites = [];
  let savedState = {
    usCompanyRadar: {
      config: {
        autoEnrichEnabled: "1",
        maxEnrichments: "1",
        autoPublishEnabled: "1"
      },
      candidates: [],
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
    discoveryService: {
      discover: async () => ({
        candidates: [{
          id: "candidate_1",
          nameEn: "Acme AI",
          sourceUrl: "https://example.com/acme",
          status: "discovered",
          confidence: 0.6,
          discoveredAt: "2026-06-30T00:00:00.000Z",
          updatedAt: "2026-06-30T00:00:00.000Z"
        }],
        sourceResults: []
      })
    },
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
  const result = await service.runManualScan({ actor: "test" });
  assert.equal(result.latestRun.autoPublished, 1);
  assert.equal(result.candidates[0].ingestStatus, "completed");
  assert.equal(result.candidates[0].publishedUsCompanyId, "candidate_1");
  assert.equal(nativeWrites.length, 2);
});

test("admin manual company add enriches and publishes when gates pass", async () => {
  const nativeWrites = [];
  let savedState = { usCompanyRadar: { config: { autoPublishEnabled: "1" }, candidates: [], runs: [] } };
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
        confidence: 0.92,
        website: "https://anthropic.com",
        fundingAmount: "$450M",
        fundingRound: "Series C",
        oneLinerEn: "Anthropic is an AI safety and research company.",
        sourceUrls: ["https://anthropic.com", "https://techcrunch.com/anthropic"],
        enrichmentSummary: { sourceCount: 2, strongSources: 1 }
      })
    }
  });

  const result = await service.runAction({ actor: "test", action: "add-company", companyName: "Anthropic" });

  assert.equal(result.action, "add-company");
  assert.equal(result.candidates[0].nameEn, "Anthropic");
  assert.equal(result.candidates[0].ingestStatus, "completed");
  assert.equal(result.candidates[0].publishedUsCompanyId, result.candidates[0].id);
  assert.equal(nativeWrites.length, 2);
});

test("admin process-existing can publish already ready candidates without a new scan", async () => {
  const nativeWrites = [];
  let savedState = {
    usCompanyRadar: {
      config: { enabled: "1", autoPublishEnabled: "1", autoEnrichEnabled: "0" },
      candidates: [{
        id: "candidate_ready",
        nameEn: "Ready AI",
        status: "auto_publish_ready",
        confidence: 0.91,
        website: "https://ready.ai",
        fundingAmount: "$12M",
        fundingRound: "seed",
        oneLinerEn: "Ready AI builds enterprise AI software.",
        sourceUrls: ["https://ready.ai", "https://example.com/ready"],
        enrichmentSummary: { sourceCount: 2, strongSources: 1 }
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
    postgresWikiStore: createAtomicPostgresStore(nativeWrites)
  });
  const result = await service.runAction({ action: "process-existing", actor: "test" });
  const candidate = result.candidates.find((item) => item.id === "candidate_ready");
  assert.equal(candidate.ingestStatus, "completed");
  assert.equal(candidate.publishedUsCompanyId, "candidate_ready");
  assert.equal(nativeWrites.length, 2);
});
