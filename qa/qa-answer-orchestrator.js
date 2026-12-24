const { formatCompanyFullInfo } = require("../company/model/company-profile-formatter.js");
const {
  resolveDirectCompanyLookup,
  buildEntrySourceCitations
} = require("./company-resolver.js");
const { resolveFinancingRadarQuestion } = require("./radar-answerer.js");
const { finalizeQaResult } = require("./result-finalizer.js");
const {
  buildQaRetrievalStrategy,
  createQaRetrievalTrace
} = require("./retrieval-strategy.js");
const {
  answerQuestionWithGeneralModelFallback,
  shouldUseDirectModelFallback
} = require("./model-answer-service.js");
const {
  answerQuestionWithAgenticRag,
  resolveQaAgenticMaxRounds
} = require("./agentic-rag-service.js");

async function answerWithoutRetrieval({
  state,
  question,
  entryId,
  conversationHistory,
  modelAvailable,
  apiKey,
  getModelConfig,
  fetchImpl,
  audit,
  appendAuditEvent,
  ragEvaluationService,
  observabilityService,
  retrievalTrace,
  strategy
}) {
  const radarAnswer = !entryId && resolveFinancingRadarQuestion(state, question);
  if (radarAnswer) {
    return finalizeQaResult({
      question,
      entryId: "",
      contexts: radarAnswer.contexts,
      result: radarAnswer.result,
      ragEvaluationService,
      observabilityService,
      retrievalTrace,
      strategy,
      appendAuditEvent
    });
  }
  if (!entryId && shouldUseDirectModelFallback(question)) {
    return answerWithoutContexts({
      question,
      entryId: "",
      conversationHistory,
      modelAvailable,
      apiKey,
      getModelConfig,
      fetchImpl,
      audit,
      appendAuditEvent,
      ragEvaluationService,
      observabilityService,
      retrievalTrace,
      strategy,
      localAnswer: "你好，我是 Wiki 问答助手。"
    });
  }
  const directCompanyRecord = !entryId && !strategy.requiresExternalEvidence
    ? resolveDirectCompanyLookup(state, question)
    : null;
  if (!directCompanyRecord) return null;
  const contexts = [{
    id: directCompanyRecord.id,
    entryTitle: directCompanyRecord.title,
    sourceId: directCompanyRecord.sourceIds?.[0] || "",
    sourceTitle: "Wiki条目",
    retrievalMethod: "wiki",
    sourceType: "wiki",
    text: [directCompanyRecord.summary, directCompanyRecord.companyIntro, ...Object.values(directCompanyRecord.sections || {})].filter(Boolean).join("\n\n").slice(0, 5000),
    score: 100
  }];
  return finalizeQaResult({
    question,
    entryId: directCompanyRecord.id,
    contexts,
    result: {
      ok: true,
      engine: "company-profile",
      answer: formatCompanyFullInfo(directCompanyRecord, { includeSourceCount: true }),
      citations: buildEntrySourceCitations(state, directCompanyRecord)
    },
    ragEvaluationService,
    observabilityService,
    retrievalTrace: createQaRetrievalTrace(buildQaRetrievalStrategy(question)),
    strategy: buildQaRetrievalStrategy(question),
    appendAuditEvent
  });
}

async function answerWithoutContexts({
  question,
  entryId,
  conversationHistory,
  modelAvailable,
  apiKey,
  getModelConfig,
  fetchImpl,
  audit,
  appendAuditEvent,
  ragEvaluationService,
  observabilityService,
  retrievalTrace,
  strategy,
  localAnswer = "当前没有可用于回答的已发布条目。"
}) {
  const result = modelAvailable
    ? await answerQuestionWithGeneralModelFallback({
      question,
      conversationHistory,
      apiKey,
      getModelConfig,
      fetchImpl,
      audit,
      appendAuditEvent
    })
    : { ok: true, engine: "local", answer: localAnswer, citations: [] };
  return finalizeQaResult({
    question,
    entryId,
    contexts: [],
    result,
    ragEvaluationService,
    observabilityService,
    retrievalTrace,
    strategy,
    appendAuditEvent
  });
}

async function answerWithAgenticFallback(options) {
  try {
    const agenticResult = await answerQuestionWithAgenticRag({
      state: options.state,
      question: options.question,
      entryId: options.entryId,
      initialContexts: options.contexts,
      fallback: options.fallback,
      conversationHistory: options.conversationHistory,
      apiKey: options.apiKey,
      getModelConfig: options.getModelConfig,
      normalizeCitations: options.normalizeCitations,
      embeddingService: options.embeddingService,
      vectorStore: options.vectorStore,
      rerankerService: options.rerankerService,
      audit: options.audit,
      appendAuditEvent: options.appendAuditEvent,
      fetchImpl: options.fetchImpl,
      strategy: options.strategy,
      retrievalTrace: options.retrievalTrace,
      maxRounds: resolveQaAgenticMaxRounds({ entryId: options.entryId, readRuntimeEnv: options.readRuntimeEnv })
    });
    if (!agenticResult?.ok) return null;
    return finalizeQaResult({
      question: options.question,
      entryId: options.entryId,
      contexts: agenticResult.contexts || options.contexts,
      result: agenticResult.result,
      ragEvaluationService: options.ragEvaluationService,
      observabilityService: options.observabilityService,
      retrievalTrace: options.retrievalTrace,
      strategy: options.strategy,
      appendAuditEvent: options.appendAuditEvent
    });
  } catch (error) {
    await options.audit.record("qa.agentic.fallback", {
      actor: "Agentic RAG",
      question: options.question,
      entryId: options.entryId,
      reason: error.message
    });
    return null;
  }
}

module.exports = {
  answerWithAgenticFallback,
  answerWithoutContexts,
  answerWithoutRetrieval
};
