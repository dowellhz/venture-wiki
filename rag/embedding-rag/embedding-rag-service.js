"use strict";

const { createRagStageRunner, validateRagRows } = require("../rag-stage-checkpoint.js");
const { observeModelCall } = require("../../shared/model-call-observation.js");
const { chunkText } = require("../chunker.js");
const { buildRetrievalQueries } = require("../retrieval-query-builder.js");
const { formatRagContext } = require("../context-builder.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const { createEmbeddingProvider } = require("./embedding-provider.js");
const { createLocalModelRevisionReader } = require("../local-model-revision.js");
const { createRetrievalService } = require("./retrieval-service.js");
const { createSectionEvidenceService } = require("./section-evidence-service.js");

function createEmbeddingRagService({
  readRuntimeEnv,
  templates,
  intakeRules,
  normalizeWikiText,
  cleanPublicPageText,
  vectorStore = null,
  rerankerService = null,
  appendAuditEvent = async () => {},
  fetchImpl = globalThis.fetch,
  embeddingProvider: injectedEmbeddingProvider = null
}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const ragConfig = intakeRules.rag || {};
  const embeddingProvider = injectedEmbeddingProvider || createEmbeddingProvider({ readRuntimeEnv, ragConfig, audit, fetchImpl,
    readLocalModelRevision: createLocalModelRevisionReader() });
  const retrievalService = createRetrievalService({
    embedTexts: embeddingProvider.embedTexts,
    embedTextsWithIdentity: embeddingProvider.embedTextsWithIdentity,
    rerankerService,
    vectorStore,
    audit
  });
  const sectionEvidenceService = createSectionEvidenceService({
    templates,
    ragConfig,
    vectorStore,
    rerankerService,
    embedTexts: embeddingProvider.embedTexts,
    embedTextsWithIdentity: embeddingProvider.embedTextsWithIdentity
  });

  async function buildModelInput(materialOrText, context = {}) {
    const material = typeof materialOrText === "string" ? { text: materialOrText } : (materialOrText || {});
    material.sectionHints = material.sectionHints || intakeRules.companySections || {};
    context = { ...context, modelCallWarnings: material.modelCheckpointWarnings ||= [], runRagStage: createRagStageRunner({ context, material, embeddingProvider, rerankerService, vectorStore }) };
    const cleaned = cleanPublicPageText(normalizeWikiText(material.text || "", { keepParagraphs: true }));
    const fallback = normalizeWikiText(material.text || "", { keepParagraphs: true });
    const fullText = cleaned.length >= 20 ? cleaned : fallback;
    if (fullText.length <= (ragConfig.enabledOverLength || 26000)) {
      return buildBelowThresholdInput(material, fullText, context);
    }
    return buildRetrievedInput(material, fullText, context);
  }

  async function buildBelowThresholdInput(material, fullText, context = {}) {
    const sectionEvidence = await sectionEvidenceService.buildSectionEvidenceContext(material, {
      ...context,
      signal: context.signal
    });
    material.rag = {
      enabled: Boolean(sectionEvidence.text),
      originalLength: fullText.length,
      reason: "below-threshold",
      sectionEvidence: summarizeSectionEvidence(sectionEvidence)
    };
    return [
      fullText,
      sectionEvidence.text
    ].filter(Boolean).join("\n\n").slice(0, intakeRules.maxModelInputLength);
  }

  async function buildRetrievedInput(material, fullText, context = {}) {
    const chunks = chunkText(fullText, {
      chunkSize: ragConfig.chunkSize || 1400,
      chunkOverlap: ragConfig.chunkOverlap || 180
    });
    const queries = buildRetrievalQueries(material, templates);
    const selected = await context.runRagStage({ key: "material-chunks", input: { chunks, queries, limit: ragConfig.maxChunks || 24 },
      validate: validateRagRows, run: ragStageState => retrievalService.retrieveChunks(chunks, queries, {
        ...context, ragStageState, maxChunks: ragConfig.maxChunks || 24
      }) });
    const databaseChunks = await context.runRagStage({ key: "database-chunks", database: true,
      input: { queries, companyName: material.companyName || "", sourceIds: material.sourceIds || [], limit: ragConfig.databaseMaxChunks || 8 },
      validate: validateRagRows, run: ragStageState => retrievalService.retrieveDatabaseChunks(material, queries, {
        ...context, ragStageState, limit: ragConfig.databaseMaxChunks || 8
      }) });
    const sectionEvidence = await sectionEvidenceService.buildSectionEvidenceContext(material, {
      ...context,
      signal: context.signal
    });
    const providerName = embeddingProvider.resolveProviderName();
    material.rag = buildRagMetadata({
      fullText,
      chunks,
      selected,
      databaseChunks,
      sectionEvidence,
      embeddingProvider: providerName
    });
    await observeModelCall({ modelCallWarnings: material.modelCheckpointWarnings ||= [] }, "RAG_AUDIT_UNCONFIRMED", () => audit.record("rag.retrieve", {
      actor: "RAG",
      title: material.title || "",
      originalLength: fullText.length,
      chunks: chunks.length,
      selectedChunks: selected.length,
      databaseChunks: databaseChunks.length,
      sectionEvidenceGroups: sectionEvidence.groups.length,
      embeddingProvider: providerName
    }));
    return formatRetrievedInput({
      material,
      fullText,
      chunks,
      selected,
      databaseChunks,
      sectionEvidence,
      maxModelInputLength: intakeRules.maxModelInputLength
    });
  }

  return {
    buildModelInput,
    buildSectionEvidenceContext: sectionEvidenceService.buildSectionEvidenceContext,
    chunkText,
    retrieveChunks: retrievalService.retrieveChunks,
    embedTexts: embeddingProvider.embedTexts,
    embedTextsWithIdentity: embeddingProvider.embedTextsWithIdentity,
    resolveEmbeddingIdentity: embeddingProvider.resolveEmbeddingIdentity
  };
}

function buildRagMetadata({ fullText, chunks, selected, databaseChunks, sectionEvidence, embeddingProvider }) {
  return {
    enabled: true,
    originalLength: fullText.length,
    totalChunks: chunks.length,
    selectedChunks: selected.map((chunk) => ({
      id: chunk.id,
      index: chunk.index,
      priority: chunk.priority,
      score: chunk.score,
      length: chunk.text.length
    })),
    databaseChunks: databaseChunks.map((chunk) => ({
      id: chunk.id,
      sourceId: chunk.source_id || chunk.sourceId || "",
      score: Number(chunk.score || 0)
    })),
    sectionEvidence: summarizeSectionEvidence(sectionEvidence),
    embeddingProvider
  };
}

function summarizeSectionEvidence(sectionEvidence) {
  return sectionEvidence.groups.map((group) => ({
    section: group.section,
    chunks: group.chunks.length
  }));
}

function formatRetrievedInput({
  material,
  fullText,
  chunks,
  selected,
  databaseChunks,
  sectionEvidence,
  maxModelInputLength
}) {
  const baseContext = formatRagContext({
    title: material.title || "",
    companyName: material.companyName || "",
    originalLength: fullText.length,
    totalChunks: chunks.length,
    selected: [
      ...selected,
      ...databaseChunks.map((chunk, index) => ({
        id: `db-${index + 1}`,
        index: chunks.length + index,
        priority: chunk.trust_priority || "database",
        score: Number(chunk.score || 0).toFixed ? Number(chunk.score || 0).toFixed(4) : chunk.score,
        text: chunk.content || ""
      }))
    ]
  });
  const sectionText = sectionEvidence.text || "";
  const baseLimit = Math.max(8000, maxModelInputLength - sectionText.length - 2);
  return [
    baseContext.slice(0, baseLimit),
    sectionText
  ].filter(Boolean).join("\n\n").slice(0, maxModelInputLength);
}

module.exports = {
  createEmbeddingRagService
};
