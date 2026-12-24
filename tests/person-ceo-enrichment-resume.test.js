"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createPersonCeoEnrichmentService
} = require("../person/ceo/person-ceo-enrichment-service.js");

test("person CEO enrichment retains failure state and resumes from persisted facts", async () => {
  let state = {
    entries: [
      {
        id: "person_1",
        type: "人物",
        title: "张三",
        status: "已发布",
        summary: "已有可见人物简介",
        personProfile: {
          currentTitle: "CEO",
          currentCompanies: ["示例科技"],
          companyRelations: [{
            companyEntryId: "company_1",
            companyId: "company_1",
            companyName: "示例科技",
            role: "CEO"
          }]
        },
        personFacts: [],
        evidence: [],
        sections: {}
      },
      { id: "company_1", type: "公司", title: "示例科技", status: "已发布" }
    ]
  };
  let latestReads = 0;
  let searchCalls = 0;
  const stateAdapter = {
    hasStateAccess: () => true,
    readStateForStart: async () => clone(state),
    writeStartedState: async (next) => { state = clone(next); },
    readLatestState: async () => {
      latestReads += 1;
      if (latestReads === 1) throw new Error("temporary repository read failure");
      return clone(state);
    },
    writeCompletedState: async (next) => { state = clone(next); },
    writeFailedState: async (next) => { state = clone(next); }
  };
  const context = {
    checkpointData: null,
    checkpoint: async (patch) => {
      context.checkpointData = { ...(context.checkpointData || {}), ...clone(patch) };
    }
  };
  const service = createPersonCeoEnrichmentService({
    personCeoEnrichmentStateAdapter: stateAdapter,
    crawlerService: {
      fetchCompanyInfoByQueries: async () => {
        searchCalls += 1;
        return {
          pages: [{
            title: "示例科技管理团队",
            url: "https://example.test/team",
            rawText: "张三现任示例科技 CEO。"
          }]
        };
      }
    },
    appendAuditEvent: async () => {},
    recordEntryVersionFromState: async () => null,
    now: () => "2026-08-11T00:00:00.000Z",
    id: (prefix, parts = []) => `${prefix}_${parts.join("_")}`,
    minParsedTextLength: 10
  });
  const payload = {
    jobId: "job_person_1_company_1",
    personId: "person_1",
    personName: "张三",
    companyId: "company_1",
    companyName: "示例科技",
    role: "CEO"
  };

  const failed = await service.enrichPersonFromJob(payload, context);
  const searchesAfterFailure = searchCalls;
  assert.equal(failed.ok, false);
  assert.equal(failed.retainedContent, true);
  assert.equal(failed.nextStep, "facts_cleaned");
  assert.equal(state.entries[0].summary, "已有可见人物简介");
  assert.equal(state.entries[0].personProfile.enrichmentStatus, "failed");
  assert.equal(state.entries[0].personEnrichmentJobs[0].status, "failed");
  assert.equal(
    context.checkpointData.personCeoEnrichment.completedStages.includes("facts_extracted"),
    true
  );
  const evidenceArtifact = context.checkpointData.personCeoEnrichment
    .artifactsByStage.evidence_normalized.evidenceArtifact;
  assert.equal(evidenceArtifact.bundle.schemaVersion, 1);
  assert.equal(evidenceArtifact.bundle.provenance.strategy, "cn-chromium-search");
  assert.equal(evidenceArtifact.artifactRef.kind, "research-evidence-bundle");

  const resumed = await service.enrichPersonFromJob(payload, context);
  assert.equal(resumed.ok, true);
  assert.equal(searchCalls, searchesAfterFailure);
  assert.equal(context.checkpointData.personCeoEnrichment.stage, "completed");
  assert.equal(state.entries[0].personProfile.enrichmentStatus, "completed");
});

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
