"use strict";

const { Result } = require("../shared/result.js");
const {
  hashDocumentValue,
  nowIso,
  singleLine
} = require("../shared/document-analysis-utils.js");
const { createEvidenceBundleArtifact } = require("../research/evidence-bundle.js");
const {
  PROSPECTUS_RESEARCH_PIPELINE_DEFINITION
} = require("./prospectus-research-pipeline-definition.js");

function createProspectusResearchCheckpointService({
  prospectusStore,
  now = () => new Date().toISOString()
} = {}) {
  async function persist(input = {}) {
    const prospectusId = singleLine(input.prospectusId);
    if (!prospectusId || !prospectusStore?.readProspectusById || !prospectusStore?.upsertProspectus) {
      return Result.fail("招股书研究检查点存储未配置");
    }
    const prospectus = await prospectusStore.readProspectusById(prospectusId);
    if (!prospectus) return Result.fail("招股书研究检查点目标不存在");
    const checkpoint = buildResearchCheckpoint({ ...input, now });
    const bundleResult = input.researchDossier?.version && prospectusStore.replaceProspectusResearchBundle
      ? await prospectusStore.replaceProspectusResearchBundle(prospectusId, input.researchDossier)
      : null;
    if (bundleResult?.ok === false) return bundleResult;
    const result = await prospectusStore.upsertProspectus({
      ...prospectus,
      data: { ...(prospectus.data || {}), researchCheckpoint: checkpoint },
      updatedAt: nowIso(now)
    });
    return result?.ok === false ? result : Result.ok({ prospectusId, checkpoint });
  }

  function restore(value = {}, metadata = {}) {
    if (!value || value.version !== 1 || value.stage !== "evidence_ready") return null;
    if (value.identityHash !== buildIdentityHash(metadata)) return null;
    if (!value.researchPlan || !Array.isArray(value.externalSources) || !value.researchDossier?.version) return null;
    const evidenceArtifact = value.evidenceBundle && value.evidenceArtifactRef
      ? { bundle: value.evidenceBundle, artifactRef: value.evidenceArtifactRef }
      : buildProspectusEvidenceArtifact({
          prospectusId: value.prospectusId,
          metadata,
          externalSources: value.externalSources,
          researchDossier: value.researchDossier,
          completedAt: value.completedAt,
          identityHash: value.identityHash
        });
    return {
      researchPlan: value.researchPlan,
      externalSources: value.externalSources,
      researchDossier: value.researchDossier,
      evidenceBundle: evidenceArtifact.bundle,
      evidenceArtifactRef: evidenceArtifact.artifactRef,
      completedAt: value.completedAt
    };
  }

  return { persist, restore };
}

function buildResearchCheckpoint(input = {}) {
  const identityHash = buildIdentityHash(input.metadata);
  const completedAt = nowIso(input.now);
  const evidenceArtifact = buildProspectusEvidenceArtifact({
    ...input,
    identityHash,
    completedAt
  });
  return {
    version: 1,
    stage: "evidence_ready",
    designVersion: PROSPECTUS_RESEARCH_PIPELINE_DEFINITION.designVersion,
    prospectusId: singleLine(input.prospectusId),
    identityHash,
    researchPlan: input.researchPlan || {},
    externalSources: input.externalSources || [],
    researchDossier: input.researchDossier || {},
    sourceCount: input.externalSources?.length || 0,
    evidenceCount: input.researchDossier?.evidence?.length || 0,
    acceptedExternalInsightCount: (input.researchDossier?.externalInsights || []).filter((item) => item.accepted).length,
    evidenceBundle: evidenceArtifact.bundle,
    evidenceArtifactRef: evidenceArtifact.artifactRef,
    completedAt
  };
}

function buildProspectusEvidenceArtifact(input = {}) {
  const sources = Array.isArray(input.externalSources) ? input.externalSources : [];
  const dossier = input.researchDossier || {};
  const claims = (Array.isArray(dossier.claims) ? dossier.claims : []).map((claim) => ({
    text: claim.text || claim.claim || claim.summary || "",
    domain: claim.domain || claim.section || "prospectus",
    confidence: claim.confidence,
    sourceIds: claim.sourceIds || claim.sourceRefs || [],
    sourceUrls: claim.sourceUrls || [],
    inference: Boolean(claim.inference)
  })).filter((claim) => claim.text);
  return createEvidenceBundleArtifact({
    inputRevision: input.identityHash || buildIdentityHash(input.metadata),
    collectedAt: input.completedAt || nowIso(input.now),
    subject: {
      kind: "prospectus",
      id: singleLine(input.prospectusId) || undefined,
      name: singleLine(input.metadata?.companyName) || "prospectus"
    },
    provenance: {
      producer: "industry-prospectus",
      strategy: "cn-external-research",
      providers: ["configured-search"],
      designVersion: PROSPECTUS_RESEARCH_PIPELINE_DEFINITION.designVersion,
      promptVersion: String(dossier.version || ""),
      modelRevision: String(dossier.generation?.model || "")
    },
    sources,
    claims,
    conflicts: dossier.conflicts || [],
    completeness: {
      status: dossier.generation?.status === "degraded" ? "partial" : (sources.length ? "collected" : "partial"),
      gaps: normalizeGapDescriptions(dossier.coverage?.gaps || input.researchPlan?.gaps)
    },
    budget: {
      searchCalls: input.researchPlan?.queries?.length || 0,
      modelCalls: dossier.generation?.status ? 1 : 0
    }
  });
}

function normalizeGapDescriptions(values = []) {
  return (Array.isArray(values) ? values : []).map((value) => (
    typeof value === "string"
      ? value
      : value?.reason || value?.description || value?.domain || value?.section || ""
  )).filter(Boolean);
}

function buildIdentityHash(metadata = {}) {
  return hashDocumentValue([
    singleLine(metadata.companyName),
    singleLine(metadata.originalUrl),
    singleLine(metadata.filingDate),
    Number(metadata.pageCount || 0)
  ].join("|"), "prospectus_research_identity");
}

module.exports = {
  buildIdentityHash,
  buildProspectusEvidenceArtifact,
  buildResearchCheckpoint,
  createProspectusResearchCheckpointService
};
