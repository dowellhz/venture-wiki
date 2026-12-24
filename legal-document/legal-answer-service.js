"use strict";

const { createLegalCitationService } = require("./legal-citation-service.js");
const {
  buildCommonKnowledgeAnswerInstructions,
  buildLegalAnswerInstructions,
  buildWebAugmentedAnswerInstructions
} = require("./legal-answer-instructions.js");
const { buildLocalLegalAnswer } = require("./legal-local-answer-builder.js");
const { createLegalAnswerQualityGateService } = require("./legal-answer-quality-gate-service.js");

const LEGAL_CITATION_LIMIT = 5;
const LEGAL_CONTEXT_LIMIT = 14;
const LEGAL_CONTEXT_FILE_LIMIT = 4;

function createLegalAnswerService({
  legalModelAnswerer = null,
  citationService = createLegalCitationService(),
  qualityGateService = createLegalAnswerQualityGateService({ legalModelAnswerer }),
  now = () => new Date().toISOString()
} = {}) {
  async function answer({ answerMode = "file", question = "", hits = [], files = [], history = [], retrievalTrace = null } = {}) {
    const mode = normalizeAnswerMode(answerMode);
    if (mode === "common" || mode === "web") {
      return answerFromOpenMode({ answerMode: mode, question, hits, files, history, retrievalTrace, citationService, legalModelAnswerer, qualityGateService, now });
    }
    const fallback = buildGroundedFallback({ question, hits, files, citationService, retrievalTrace, now });
    if (!hits.length || !legalModelAnswerer?.answer) return fallback;
    if (legalModelAnswerer.isAvailable?.() === false) return fallback;

    try {
      const modelResult = await legalModelAnswerer.answer({
        question,
        history,
        contexts: buildModelContexts(hits, { limit: LEGAL_CONTEXT_LIMIT, maxPerFile: LEGAL_CONTEXT_FILE_LIMIT }),
        instructions: buildLegalAnswerInstructions()
      });
      const normalized = normalizeModelAnswer(modelResult, hits, citationService);
      if (!normalized.citations.length) return fallback;
      return applyQualityGate({ qualityGateService, question, answerMode: mode, hits, citationService, result: {
        answer: normalized.answer || fallback.answer,
        citations: normalized.citations,
        retrievalTrace: {
          ...fallback.retrievalTrace,
          answerEngine: "legal-model",
          modelCitationCount: normalized.citations.length
        },
        engine: "legal-model"
      } });
    } catch (error) {
      return {
        ...fallback,
        retrievalTrace: {
          ...fallback.retrievalTrace,
          answerEngine: "legal-local",
          modelError: error.message || String(error)
        }
      };
    }
  }

  return { answer };
}

async function answerFromOpenMode({
  answerMode = "common",
  question = "",
  hits = [],
  files = [],
  history = [],
  retrievalTrace = null,
  citationService = createLegalCitationService(),
  legalModelAnswerer = null,
  qualityGateService = createLegalAnswerQualityGateService({ legalModelAnswerer }),
  now = () => new Date().toISOString()
} = {}) {
  const fallback = hits.length
    ? {
      ...buildGroundedFallback({ question, hits, files, citationService, retrievalTrace, now }),
      answerMode
    }
    : buildCommonKnowledgeUnavailableAnswer({ retrievalTrace, now });
  if (!legalModelAnswerer?.answer || legalModelAnswerer.isAvailable?.() === false) return fallback;
  try {
    const contexts = buildModelContexts(hits, { limit: LEGAL_CONTEXT_LIMIT, maxPerFile: LEGAL_CONTEXT_FILE_LIMIT, webLimit: 3 });
    const modelResult = await legalModelAnswerer.answer({
      question,
      history,
      contexts,
      instructions: answerMode === "web" ? buildWebAugmentedAnswerInstructions() : buildCommonKnowledgeAnswerInstructions()
    });
    const normalized = contexts.length
      ? normalizeModelAnswer(modelResult, hits, citationService)
      : { answer: normalizeCommonKnowledgeAnswer(modelResult), citations: [] };
    if (!normalized.answer) return fallback;
    return applyQualityGate({ qualityGateService, question, answerMode, hits, citationService, contexts, result: {
      answer: normalized.answer,
      citations: normalized.citations,
      retrievalTrace: {
        ...(retrievalTrace || {}),
        status: answerMode === "web"
          ? (contexts.some((context) => context.sourceType === "web") ? "web_augmented" : "web_no_sources")
          : (contexts.length ? "common_knowledge_with_files" : "common_knowledge"),
        checkedAt: now(),
        answerMode,
        answerEngine: "legal-model",
        contextCount: contexts.length,
        webContextCount: contexts.filter((context) => context.sourceType === "web").length,
        modelCitationCount: normalized.citations.length
      },
      engine: "legal-model",
      answerMode
    } });
  } catch (error) {
    return {
      ...fallback,
      retrievalTrace: {
        ...fallback.retrievalTrace,
        modelError: error.message || String(error)
      }
    };
  }
}

async function applyQualityGate({ qualityGateService, question, answerMode, hits, citationService, contexts = null, result }) {
  const review = await qualityGateService.review({
    question,
    answerMode,
    answer: result.answer,
    citations: result.citations,
    contexts: contexts || buildModelContexts(hits, { limit: LEGAL_CONTEXT_LIMIT, maxPerFile: LEGAL_CONTEXT_FILE_LIMIT, webLimit: 3 })
  });
  if (review.status !== "revised" && review.status !== "passed") {
    return withQualityTrace(result, review);
  }
  const normalized = hits.length
    ? normalizeModelAnswer({ answer: review.answer, citations: review.citations }, hits, citationService)
    : { answer: normalizeCommonKnowledgeAnswer({ answer: review.answer }), citations: [] };
  if (!normalized.answer || (hits.length && !normalized.citations.length)) {
    return withQualityTrace(result, { ...review, status: "rejected" });
  }
  return withQualityTrace({ ...result, answer: normalized.answer, citations: normalized.citations }, review);
}

function withQualityTrace(result, review) {
  return {
    ...result,
    retrievalTrace: {
      ...result.retrievalTrace,
      answerQualityStatus: review.status,
      answerQualityIssues: review.issues || [],
      ...(review.error ? { answerQualityError: review.error } : {})
    }
  };
}

function buildCommonKnowledgeUnavailableAnswer({ retrievalTrace = null, now = () => new Date().toISOString() } = {}) {
  return {
    answer: "当前模型不可用，无法使用通用知识模式回答。请切回“根据文件”，或稍后再试。",
    citations: [],
    retrievalTrace: {
      ...(retrievalTrace || {}),
      status: "common_knowledge_unavailable",
      checkedAt: now(),
      answerMode: "common",
      answerEngine: "legal-local"
    },
    engine: "legal-local",
    answerMode: "common"
  };
}

function buildGroundedFallback({
  question = "",
  hits = [],
  files = [],
  citationService = createLegalCitationService(),
  retrievalTrace = null,
  now = () => new Date().toISOString()
} = {}) {
  if (!hits.length) return buildNoEvidenceAnswer({ files, retrievalTrace, now });
  const citations = citationService.buildCitationsFromHits(hits, { limit: LEGAL_CITATION_LIMIT });
  if (!citations.length) return buildNoEvidenceAnswer({ files: hits.map((hit) => hit.file).filter(Boolean), retrievalTrace, now });
  return {
    answer: buildLocalLegalAnswer({ question, hits, citations }),
    citations,
    retrievalTrace: {
      ...(retrievalTrace || {}),
      status: "grounded",
      checkedAt: now(),
      returnedCitationCount: citations.length,
      answerEngine: "legal-local"
    },
    engine: "legal-local"
  };
}

function buildNoEvidenceAnswer({ files = [], retrievalTrace = null, now = () => new Date().toISOString() } = {}) {
  const indexedFiles = files.filter((file) => file.indexingStatus === "indexed");
  const pendingFiles = files.filter((file) => file.indexingStatus !== "indexed");
  const answer = indexedFiles.length
    ? "未在已索引的法律材料中找到足够依据回答该问题。"
    : "当前资料库尚未生成可检索索引，不能基于上传材料给出法律结论。";
  return {
    answer,
    citations: [],
    retrievalTrace: {
      ...(retrievalTrace || {}),
      status: "no_evidence",
      checkedAt: now(),
      indexedFileCount: indexedFiles.length,
      pendingFileCount: pendingFiles.length,
      notes: pendingFiles.length ? ["部分文件尚未完成解析或索引。"] : ["请先上传法律文件并完成索引。"],
      answerEngine: "legal-local"
    },
    engine: "legal-local"
  };
}

function buildModelContexts(hits = [], { limit = LEGAL_CITATION_LIMIT, maxPerFile = LEGAL_CONTEXT_FILE_LIMIT, webLimit = 0 } = {}) {
  const selectedHits = selectDisplayedHits(hits, { limit, maxPerFile, webLimit });
  const localHits = selectedHits.filter((hit) => hit.sourceType !== "web");
  const webHits = selectedHits.filter((hit) => hit.sourceType === "web");
  return [...localHits, ...webHits].map((hit) => {
    const webIndex = webHits.indexOf(hit);
    const localIndex = localHits.indexOf(hit);
    return {
    id: hit.id,
    citationId: hit.sourceType === "web" ? `W${webIndex + 1}` : `L${localIndex + 1}`,
    sourceType: hit.sourceType === "web" ? "web" : "file",
    fileId: hit.fileId,
    url: hit.url || "",
    title: hit.title || hit.file?.name || hit.file?.filename || (hit.sourceType === "web" ? "互联网补充来源" : "法律文件"),
    sectionPath: Array.isArray(hit.sectionPath) ? hit.sectionPath : [],
    sectionTitle: hit.sectionTitle || "",
    sectionNumber: hit.sectionNumber || "",
    text: hit.text || "",
    quote: hit.quote || "",
    locator: hit.locator || {}
    };
  });
}

function normalizeModelAnswer(modelResult = {}, hits = [], citationService = createLegalCitationService()) {
  const parsed = typeof modelResult === "string" ? parseJsonObject(modelResult) : modelResult;
  const displayedHits = selectDisplayedHits(hits, { limit: LEGAL_CONTEXT_LIMIT, maxPerFile: LEGAL_CONTEXT_FILE_LIMIT, webLimit: 3 });
  const fallbackCitations = citationService.buildCitationsFromHits(displayedHits, { limit: displayedHits.length });
  const citations = citationService.validateCitations(
    normalizeModelCitations(parsed.citations, fallbackCitations, displayedHits),
    displayedHits,
    { retrievalChunkIds: new Set(displayedHits.map((hit) => hit.id).filter(Boolean)) }
  ).slice(0, LEGAL_CITATION_LIMIT);
  const answer = normalizeAnswerCitationMarkers(sanitizeModelAnswer(parsed.answer), citations);
  return {
    answer,
    citations
  };
}

function selectDisplayedHits(hits = [], { limit = LEGAL_CITATION_LIMIT, maxPerFile = LEGAL_CONTEXT_FILE_LIMIT, webLimit = 0 } = {}) {
  const localHits = diversifyLocalHits(hits.filter((hit) => hit.sourceType !== "web"), { limit, maxPerFile });
  const webHits = hits.filter((hit) => hit.sourceType === "web").slice(0, webLimit);
  return [...localHits, ...webHits];
}

function diversifyLocalHits(hits = [], { limit = LEGAL_CONTEXT_LIMIT, maxPerFile = LEGAL_CONTEXT_FILE_LIMIT } = {}) {
  const fileIds = new Set(hits.map((hit) => hit.fileId || hit.file?.id || "").filter(Boolean));
  if (fileIds.size <= 1) return hits.slice(0, limit);
  const selected = [];
  const perFile = new Map();
  for (const hit of hits) {
    const fileId = hit.fileId || hit.file?.id || "";
    const count = perFile.get(fileId) || 0;
    if (fileId && count >= maxPerFile) continue;
    selected.push(hit);
    if (fileId) perFile.set(fileId, count + 1);
    if (selected.length >= limit) return selected;
  }
  return selected;
}

function normalizeCommonKnowledgeAnswer(modelResult = {}) {
  const parsed = typeof modelResult === "string" ? parseJsonObject(modelResult) : modelResult;
  return normalizeAnswerCitationMarkers(sanitizeModelAnswer(parsed.answer), []);
}

function normalizeAnswerMode(value = "") {
  const mode = String(value || "").toLowerCase();
  if (mode === "common" || mode === "web") return mode;
  return "file";
}

function normalizeModelCitations(citations = [], fallbackCitations = [], hits = []) {
  if (!Array.isArray(citations)) return [];
  const fallbackByChunkId = new Map(fallbackCitations.map((citation) => [citation.chunkId, citation]));
  const hitIdByCitationId = new Map();
  hits.filter((hit) => hit.sourceType !== "web").forEach((hit, index) => hitIdByCitationId.set(`L${index + 1}`, hit.id));
  hits.filter((hit) => hit.sourceType === "web").forEach((hit, index) => hitIdByCitationId.set(`W${index + 1}`, hit.id));
  return citations.map((citation) => {
    const chunkId = citation.chunkId
      || citation.contextId
      || hitIdByCitationId.get(citation.citationId || citation.id)
      || citation.id;
    const fallback = fallbackByChunkId.get(chunkId) || {};
    return {
      ...fallback,
      ...citation,
      id: fallback.id || citation.citationId || citation.id,
      chunkId,
      sourceType: citation.sourceType || fallback.sourceType,
      fileId: citation.fileId || fallback.fileId,
      url: citation.url || fallback.url,
      quote: citation.quote || fallback.quote,
      locator: citation.locator || fallback.locator || {}
    };
  });
}

function parseJsonObject(content = "") {
  const trimmed = String(content || "").trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/i, "").trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) throw new Error("legal model response is not JSON");
  return JSON.parse(trimmed.slice(start, end + 1));
}

function sanitizeModelAnswer(value = "") {
  const answer = String(value || "").trim();
  if (!answer) return "";
  if (containsPromptLeak(answer)) return "";
  return answer;
}

function normalizeAnswerCitationMarkers(answer = "", citations = []) {
  const text = String(answer || "");
  if (!text) return "";
  const allowedByLowerId = new Map(citations.map((citation) => [String(citation.id || "").toLowerCase(), citation.id]));
  return text.replace(/\[\s*(?:citation\s*:\s*)?([LW]\d+)\s*\]/gi, (_match, id) => {
    const normalizedId = allowedByLowerId.get(String(id || "").toLowerCase());
    return normalizedId ? `[${normalizedId}]` : "";
  }).replace(/\[\s*citations?\s*:[^\]]+\]/gi, "")
    .replace(/[ \t]+([。；，、,.!?！？])/g, "$1");
}

function containsPromptLeak(answer = "") {
  return [
    /假设你是一个职业律师/,
    /根据所给的材料回答用户的法律问题/,
    /只能依据\s*contexts/,
    /输出\s*JSON\s*对象/,
    /citations?\s*只能引用/,
    /不要复述或输出本提示词/,
    /系统要求/
  ].some((pattern) => pattern.test(answer));
}

module.exports = {
  createLegalAnswerService,
  buildCommonKnowledgeAnswerInstructions,
  buildWebAugmentedAnswerInstructions,
  buildGroundedFallback,
  buildNoEvidenceAnswer,
  buildLegalAnswerInstructions,
  normalizeModelAnswer,
  sanitizeModelAnswer,
  normalizeAnswerCitationMarkers,
  buildLocalLegalAnswer
};
