"use strict";

const { createEvidenceBundleArtifact } = require("../research/evidence-bundle.js");

function buildCompanyEvidenceArtifact({
  enrichedMaterial,
  material,
  uploadedText,
  researchResult,
  financingSupplement,
  companyName,
  context,
  checkpoint
}) {
  const pages = Array.isArray(enrichedMaterial.publicPages) ? enrichedMaterial.publicPages : [];
  const uploadSource = uploadedText ? [{
    id: material.sourceId || `upload:${material.id || material.title || companyName}`,
    sourceType: "uploaded_primary",
    title: material.title || companyName,
    url: material.originalPath || material.path || "",
    excerpt: uploadedText.slice(0, 2000),
    sourceTrust: "uploaded_primary"
  }] : [];
  const claims = [
    ...(Array.isArray(researchResult?.claims) ? researchResult.claims : []),
    ...(Array.isArray(financingSupplement?.claims) ? financingSupplement.claims : [])
  ];
  const hasSources = uploadSource.length + pages.length > 0;
  return createEvidenceBundleArtifact({
    inputRevision: checkpoint.inputRevision,
    collectedAt: checkpoint.createdAt,
    subject: { kind: "company", id: material.companyId || undefined, name: companyName },
    provenance: {
      producer: "company-public-enrichment",
      strategy: context.ensearch === 1 ? "overseas-english-bing" : "cn-chromium-search",
      providers: [context.ensearch === 1 ? "bing-direct" : "chromium-search"],
      designVersion: checkpoint.designVersion,
      promptVersion: checkpoint.promptVersion,
      modelRevision: checkpoint.modelRevision
    },
    sources: [...uploadSource, ...pages],
    claims,
    completeness: {
      status: hasSources ? (enrichedMaterial.requireSourceVerification ? "partial" : "collected") : "empty",
      gaps: enrichedMaterial.requireSourceVerification ? ["公开来源正文不足，需补证"] : []
    },
    budget: {
      searchCalls: Number(enrichedMaterial.profileFirstResearch?.queryCount || 0),
      modelCalls: researchResult ? 1 : 0
    }
  });
}

module.exports = { buildCompanyEvidenceArtifact };
