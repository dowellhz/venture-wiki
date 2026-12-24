"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createNoopProspectusStore } = require("../industry-prospectus/prospectus-store-port.js");
const { createProspectusWorkflowService } = require("../industry-prospectus/prospectus-workflow-service.js");
const {
  buildParsedProspectus,
  buildValidProspectusReport,
  buildValidResearchDossier
} = require("./helpers/industry-prospectus-fixtures.js");

function createMemoryArtifactStore() {
  const values = new Map();
  return {
    async writeArtifact({ taskId, stage, value }) {
      const key = `${taskId}:${stage}:${values.size}`;
      values.set(key, structuredClone(value));
      return { version: 1, kind: "memory-prospectus-artifact", key, stage };
    },
    async readArtifact(reference) {
      return values.has(reference.key) ? structuredClone(values.get(reference.key)) : null;
    }
  };
}

function createCheckpointContext() {
  return {
    checkpointData: {},
    async checkpoint(patch) {
      this.checkpointData = { ...this.checkpointData, ...structuredClone(patch) };
      return { ok: true };
    },
    reportProgress() {}
  };
}

test("prospectus workflow resumes after a persist failure without repeating expensive completed stages", async () => {
  const store = createNoopProspectusStore();
  const context = createCheckpointContext();
  const calls = { acquire: 0, parse: 0, analyze: 0, persist: 0, publish: 0 };
  const persistedIds = [];
  const service = createProspectusWorkflowService({
    acquisitionService: {
      acquire: async () => {
        calls.acquire += 1;
        return {
          ok: true,
          sourceType: "upload",
          filename: "filing.pdf",
          mime: "application/pdf",
          size: 1000,
          pdfRef: "/tmp/filing.pdf",
          stagedPath: "/tmp/filing.pdf"
        };
      }
    },
    parserService: {
      parseProspectus: async () => {
        calls.parse += 1;
        return buildParsedProspectus();
      }
    },
    analysisService: {
      analyzeProspectus: async () => {
        calls.analyze += 1;
        return {
          ok: true,
          report: buildValidProspectusReport(),
          researchDossier: buildValidResearchDossier(),
          externalSources: [],
          sources: []
        };
      },
      auditProspectusAnalysis: async () => ({
        ok: true,
        audit: { ok: true, findings: [], blockingFindings: [], checked: ["fixture"], limitations: [] }
      })
    },
    prospectusStore: store,
    draftStore: {
      writeIndustryAnalysisDraft: async (value) => {
        calls.persist += 1;
        persistedIds.push({ sourceId: value.source.id, pipelineId: value.pipelineItem.id });
        return calls.persist === 1 ? { ok: false, error: "temporary commit failure" } : { ok: true };
      }
    },
    publishPort: {
      publishProspectusAnalysisDraft: async () => {
        calls.publish += 1;
        return { ok: true, entryId: "entry_checkpointed" };
      }
    },
    workflowArtifactStore: createMemoryArtifactStore(),
    now: () => "2026-10-05T00:00:00.000Z",
    id: (prefix) => `${prefix}_checkpointed`
  });
  const payload = {
    prospectusId: "prospectus_checkpointed",
    companyName: "检查点公司",
    sourceType: "upload",
    stagedPath: "/tmp/filing.pdf",
    filename: "filing.pdf"
  };

  const first = await service.createProspectusAnalysis(payload, context);
  assert.equal(first.ok, false);
  assert.equal(first.failedStep, "prospectus-persist");
  assert.equal(context.checkpointData.prospectusWorkflow.nextStep, "prospectus-persist");
  assert.equal(
    context.checkpointData.prospectusWorkflow.artifactsByStage["prospectus-analysis"].kind,
    "memory-prospectus-artifact"
  );

  const resumed = await service.resumeProspectusAnalysis(payload.prospectusId, payload, context);
  assert.equal(resumed.ok, true);
  assert.equal(resumed.entryId, "entry_checkpointed");
  assert.deepEqual(calls, { acquire: 1, parse: 1, analyze: 1, persist: 2, publish: 1 });
  assert.deepEqual(persistedIds[1], persistedIds[0]);
  assert.equal(context.checkpointData.prospectusWorkflow.nextStep, "");
  assert.equal(context.checkpointData.prospectusWorkflow.stage, "prospectus-publish");

  const revised = await service.resumeProspectusAnalysis(payload.prospectusId, {
    ...payload,
    userFocus: "新增竞争格局核验"
  }, context);
  assert.equal(revised.ok, true);
  assert.deepEqual(calls, { acquire: 1, parse: 1, analyze: 2, persist: 3, publish: 2 });
});
