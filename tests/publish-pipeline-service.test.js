"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { createUsCompanyIngestService } = require("../us-company/ingest-service.js");
const { createDurablePipelineStore } = require("./helpers/durable-pipeline-store.js");

test("native publication persists its generated draft before review and reuses it after restart", async () => {
  const store = createDurablePipelineStore();
  let generations = 0;
  let reviews = 0;
  let commits = 0;
  store.commitUsCompanyPublish = async ({ meta }) => {
    assert.ok(meta.pipelineLease.taskId);
    commits += 1;
    return { ok: true, companyId: "c", sources: 1, versions: 1 };
  };
  const deps = {
    usCompanyStore: store,
    profileService: { getRevision: () => "model-v1", enhanceCandidateProfile: async (candidate) => {
      generations += 1; return { ...candidate, summary: "Complete generated company profile", sections: { 公司简介: "Company profile" } };
    } },
    fundingParticipantReviewService: { reviewCandidate: async (candidate) => {
      reviews += 1;
      const draft = [...store.records.values()][0].data.artifactsByStage.profile;
      assert.equal(draft.candidate.summary, "Complete generated company profile");
      if (reviews === 1) throw new Error("review offline");
      return { candidate };
    } }
  };
  const candidate = { id: "c", nameEn: "Acme" };
  await assert.rejects(createUsCompanyIngestService(deps).publishCandidate(candidate), /review offline/);
  const retainedCheckpoint = [...store.records.values()][0].data;
  assert.equal(retainedCheckpoint.artifactsByStage.evidence.bundle.schemaVersion, 1);
  assert.equal(retainedCheckpoint.artifactsByStage.evidence.bundle.provenance.strategy, "overseas-english-bing");
  assert.equal(retainedCheckpoint.artifactsByStage.evidence.artifactRef.kind, "research-evidence-bundle");
  assert.equal(commits, 0);
  assert.equal((await createUsCompanyIngestService(deps).publishCandidate(candidate)).ok, true);
  assert.equal(generations, 1);
  assert.equal(commits, 1);
});
