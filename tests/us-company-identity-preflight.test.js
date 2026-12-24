"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createUsCompanyIngestService,
  resolveUsCompanyIdentityBeforeCreate
} = require("../us-company/ingest-service.js");

test("overseas identity preflight allows a persisted create-new decision", async () => {
  const requests = [];
  const result = await resolveUsCompanyIdentityBeforeCreate({
    companyId: "candidate_1",
    candidate: {
      id: "candidate_1",
      workflowRevision: 4,
      nameEn: "Acme",
      nameZh: "艾克米",
      website: "https://acme.example"
    },
    resolveEntityBeforeCreate: async (request) => {
      requests.push(request);
      return { ok: true, allowCreate: true, decision: { outcome: "create_new" } };
    }
  });

  assert.equal(result.ok, true);
  assert.equal(requests[0].scopeKey, "overseas:company-candidate");
  assert.equal(requests[0].subjectRevision, "4");
  assert.deepEqual(requests[0].aliases, ["艾克米"]);
});

test("overseas identity preflight retains candidates that require entity review", async () => {
  const result = await resolveUsCompanyIdentityBeforeCreate({
    companyId: "candidate_1",
    candidate: { id: "candidate_1", nameEn: "Acme" },
    resolveEntityBeforeCreate: async () => ({
      ok: true,
      allowCreate: false,
      requiresManualReview: true,
      candidates: [{ identityId: "identity_1" }],
      decision: { outcome: "manual_review", reason: "ambiguous overseas entity" }
    })
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "IDENTITY_MANUAL_REVIEW_REQUIRED");
  assert.equal(result.contentRetained, true);
});

test("US publish checkpoints identity projection after the atomic company commit", async () => {
  const calls = [];
  const service = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    profileService: {
      enhanceCandidateProfile: async (candidate) => ({
        ...candidate,
        oneLinerZh: "Acme 是一家海外软件公司。",
        sections: { 公司简介: "Acme 是一家海外软件公司。" }
      })
    },
    usCompanyStore: {
      commitUsCompanyPublish: async ({ company }) => {
        calls.push(["publish", company.id]);
        return { ok: true, companyId: company.id, sources: 0, versions: 1 };
      }
    },
    resolveEntityBeforeCreate: async () => ({ ok: true, allowCreate: true }),
    projectPublishedIdentity: async ({ companyId, company }) => {
      calls.push(["identity", companyId, company.nameEn]);
      return { ok: true };
    }
  });

  const result = await service.publishCandidate({ id: "candidate_1", nameEn: "Acme" });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [
    ["publish", "candidate_1"],
    ["identity", "candidate_1", "Acme"]
  ]);
});

test("US publish does not start expensive stages when identity review blocks creation", async () => {
  let pipelineStarted = false;
  const service = createUsCompanyIngestService({
    runPublishPipeline: async () => { pipelineStarted = true; },
    usCompanyStore: { commitUsCompanyPublish: async () => ({ ok: true }) },
    resolveEntityBeforeCreate: async () => ({
      ok: true,
      allowCreate: false,
      requiresManualReview: true,
      decision: { reason: "ambiguous entity" }
    })
  });

  const result = await service.publishCandidate({ id: "candidate_1", nameEn: "Acme" });

  assert.equal(result.ok, false);
  assert.equal(result.code, "IDENTITY_MANUAL_REVIEW_REQUIRED");
  assert.equal(pipelineStarted, false);
});
