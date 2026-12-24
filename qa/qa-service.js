const { Result } = require("../shared/result.js");
const { finalizeQaResult } = require("./result-finalizer.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  answerQuestionLocally,
  buildQaRetrievalStrategy,
  createQaRetrievalTrace,
  normalizeConversationHistory
} = require("./retrieval-strategy.js");
const { buildAnswerContexts } = require("./context-builder.js");
const {
  answerQuestionWithContextsModel
} = require("./model-answer-service.js");
const {
  expandSearchQueriesWithAgenticModel
} = require("./agentic-rag-service.js");
const {
  answerWithAgenticFallback,
  answerWithoutContexts,
  answerWithoutRetrieval
} = require("./qa-answer-orchestrator.js");
const {
  buildCitationProvenanceQuery,
  buildUnverifiedProvenanceResult,
  hasNumericEvidenceCoverage,
  requiresExternalEvidence,
  selectExternalEvidenceContexts
} = require("./citation-provenance-policy.js");

function createQaService({
  readQaState = null,
  getModelConfig: readModelConfig,
  readRuntimeEnv = () => "",
  appendAuditEvent,
  normalizeCitations,
  embeddingService = null,
  vectorStore = null,
  rerankerService = null,
  ragEvaluationService = null,
  observabilityService = null,
  knowledgeGapService = null,
  fetchImpl = globalThis.fetch
}) {
  function getModelConfig(role) {
    const config = readModelConfig(role);
    return {
      ...config,
      model: config.model || readRuntimeEnv("DEEPSEEK_MODEL") || "deepseek-chat",
      baseUrl: config.baseUrl || readRuntimeEnv("DEEPSEEK_BASE_URL") || "https://api.deepseek.com"
    };
  }

  const emitAuditEvent = async (type, detail) => {
    await appendAuditEvent?.(type, detail);
    if (type !== "qa.answer.audit" || !knowledgeGapService?.recordFromQaAudit) return;
    try {
      await knowledgeGapService.recordFromQaAudit(detail);
    } catch (error) {
      await appendAuditEvent?.("qa.knowledge_gap.record_failed", {
        actor: "QA知识缺口",
        question: detail?.question || "",
        entryId: detail?.entryId || "",
        reason: error?.message || String(error),
        contentRetained: true
      });
    }
  };
  const audit = createAuditRecorder(emitAuditEvent);
  const entryQaContextCache = new Map();

  async function answerQuestion(payload = {}) {
    const question = String(payload.question || "").trim();
    const entryId = String(payload.entryId || "").trim();
    const conversationHistory = normalizeConversationHistory(payload.conversationHistory);
    if (!question) return Result.fail("问题不能为空");
    if (!readQaState) return Result.fail("QA state reader unavailable");
    const state = await readQaState({ entryId, question, payload });

    const config = getModelConfig("qa");
    const apiKey = config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || "";
    const strategy = buildQaRetrievalStrategy(question);
    const provenanceRequired = requiresExternalEvidence(strategy);
    const retrievalQuestion = provenanceRequired
      ? buildCitationProvenanceQuery(question, conversationHistory)
      : question;
    const retrievalTrace = createQaRetrievalTrace(strategy);
    const modelAvailable = Boolean(apiKey) || config.requiresApiKey === false;

    const earlyResult = await answerWithoutRetrieval({
      state,
      question,
      entryId,
      conversationHistory,
      modelAvailable,
      apiKey,
      getModelConfig,
      fetchImpl,
      audit,
      appendAuditEvent: emitAuditEvent,
      ragEvaluationService,
      observabilityService,
      retrievalTrace,
      strategy
    });
    if (earlyResult) return earlyResult;

    const fastEntryMode = Boolean(entryId) && payload.deepSearch !== true;
    const agenticSearchQueries = modelAvailable && !fastEntryMode
      ? await expandSearchQueriesWithAgenticModel({
        question,
        conversationHistory,
        strategy,
        apiKey,
        getModelConfig,
        fetchImpl,
        audit,
        appendAuditEvent: emitAuditEvent
      })
      : [];
    const retrievedContexts = await buildAnswerContexts(state, retrievalQuestion, {
      entryId,
      searchQueries: agenticSearchQueries,
      conversationHistory,
      embeddingService,
      vectorStore,
      rerankerService,
      audit,
      appendAuditEvent: emitAuditEvent,
      contextCache: entryQaContextCache,
      strategy,
      retrievalTrace
    });
    const contexts = provenanceRequired
      ? selectExternalEvidenceContexts(retrievedContexts)
      : retrievedContexts;
    if (!contexts.length) {
      if (provenanceRequired) {
        return finalizeQaResult({
          question,
          entryId,
          contexts,
          result: buildUnverifiedProvenanceResult(),
          ragEvaluationService,
          observabilityService,
          retrievalTrace,
          strategy,
          appendAuditEvent: emitAuditEvent
        });
      }
      return answerWithoutContexts({
        question,
        entryId,
        conversationHistory,
        modelAvailable,
        apiKey,
        getModelConfig,
        fetchImpl,
        audit,
        appendAuditEvent: emitAuditEvent,
        ragEvaluationService,
        observabilityService,
        retrievalTrace,
        strategy
      });
    }
    if (provenanceRequired && !hasNumericEvidenceCoverage(retrievalQuestion, contexts)) {
      return finalizeQaResult({
        question,
        entryId,
        contexts,
        result: buildUnverifiedProvenanceResult(),
        ragEvaluationService,
        observabilityService,
        retrievalTrace,
        strategy,
        appendAuditEvent: emitAuditEvent
      });
    }

    const fallback = answerQuestionLocally(contexts);
    if (!modelAvailable) {
      if (provenanceRequired) {
        return finalizeQaResult({
          question,
          entryId,
          contexts,
          result: buildUnverifiedProvenanceResult(),
          ragEvaluationService,
          observabilityService,
          retrievalTrace,
          strategy,
          appendAuditEvent: emitAuditEvent
        });
      }
      return finalizeQaResult({
        question,
        entryId,
        contexts,
        result: fallback,
        ragEvaluationService,
        observabilityService,
        retrievalTrace,
        strategy,
        appendAuditEvent: emitAuditEvent
      });
    }

    if (fastEntryMode) {
      return answerQuestionWithContextsModel({
        timeoutMs: Number(readRuntimeEnv("QA_MODEL_TIMEOUT_MS") || 30000),
        question,
        entryId,
        conversationHistory,
        contexts,
        fallback,
        apiKey,
        getModelConfig,
        fetchImpl,
        normalizeCitations,
        audit,
        appendAuditEvent: emitAuditEvent,
        ragEvaluationService,
        observabilityService,
        retrievalTrace,
        strategy,
        engine: "fast-entry-deepseek"
      });
    }

    const agenticAnswer = await answerWithAgenticFallback({
      readRuntimeEnv,
      state,
      question,
      entryId,
      contexts,
      fallback,
      conversationHistory,
      apiKey,
      getModelConfig,
      normalizeCitations,
      embeddingService,
      vectorStore,
      rerankerService,
      audit,
      appendAuditEvent: emitAuditEvent,
      fetchImpl,
      ragEvaluationService,
      observabilityService,
      retrievalTrace,
      strategy
    });
    if (agenticAnswer) return agenticAnswer;

    return answerQuestionWithContextsModel({
      timeoutMs: Number(readRuntimeEnv("QA_MODEL_TIMEOUT_MS") || 30000),
      question,
      entryId,
      conversationHistory,
      contexts,
      fallback,
      apiKey,
      getModelConfig,
      fetchImpl,
      normalizeCitations,
      audit,
      appendAuditEvent: emitAuditEvent,
      ragEvaluationService,
      observabilityService,
      retrievalTrace,
      strategy,
      engine: "deepseek"
    });
  }

  return { answerQuestion };
}

module.exports = { createQaService };
