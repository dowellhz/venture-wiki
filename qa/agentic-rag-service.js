const { Annotation, END, START, StateGraph } = require("@langchain/langgraph");
const {
  buildQaAnswerAudit
} = require("./result-finalizer.js");
const {
  buildAnswerContexts,
  dedupeContexts,
  rerankMergedContexts
} = require("./context-builder.js");
const {
  addRetrievalTraceQuery,
  addRetrievalTraceStep,
  buildCoverageQueries,
  buildQaRetrievalStrategy
} = require("./retrieval-strategy.js");
const {
  callAgenticQaModel,
  normalizeAgenticQueries,
  normalizeQueryKey
} = require("./agentic-model-client.js");
const {
  PROVENANCE_STATUS,
  buildUnverifiedProvenanceResult,
  normalizeProvenanceStatus,
  requiresExternalEvidence
} = require("./citation-provenance-policy.js");

async function expandSearchQueriesWithAgenticModel({
  question,
  conversationHistory = [],
  strategy,
  apiKey,
  getModelConfig,
  fetchImpl,
  audit,
  appendAuditEvent
}) {
  try {
    const decision = await callAgenticQaModel({
      question,
      contexts: [],
      conversationHistory,
      strategy,
      apiKey,
      getModelConfig,
      fetchImpl,
      appendAuditEvent,
      mode: "search"
    });
    const queries = normalizeAgenticQueries(decision.queries, "")
      .filter((query) => normalizeQueryKey(query) !== normalizeQueryKey(question))
      .slice(0, 3);
    if (queries.length) {
      await audit.record("qa.agentic.query_expansion", {
        actor: "Agentic RAG",
        question,
        queries
      });
    }
    return queries;
  } catch (error) {
    await audit.record("qa.agentic.query_expansion_failed", {
      actor: "Agentic RAG",
      question,
      reason: error.message
    });
    return [];
  }
}

async function answerQuestionWithAgenticRag({
  state,
  question,
  entryId,
  initialContexts,
  fallback,
  conversationHistory = [],
  apiKey,
  getModelConfig,
  normalizeCitations,
  embeddingService,
  vectorStore,
  rerankerService,
  audit,
  appendAuditEvent,
  fetchImpl,
  strategy = buildQaRetrievalStrategy(question),
  retrievalTrace,
  maxRounds = resolveQaAgenticMaxRounds({ entryId })
}) {
  addRetrievalTraceStep(retrievalTrace, {
    type: "agentic_graph",
    engine: "LangGraph",
    maxRounds
  });

  const graph = createQaAgenticGraph({
    state,
    question,
    entryId,
    conversationHistory,
    apiKey,
    getModelConfig,
    normalizeCitations,
    embeddingService,
    vectorStore,
    rerankerService,
    audit,
    appendAuditEvent,
    fetchImpl,
    strategy,
    retrievalTrace,
    maxRounds
  });
  const graphResult = await graph.invoke({
    round: 0,
    contexts: dedupeContexts(initialContexts || []).slice(0, 10),
    searchedQueries: [normalizeQueryKey(question)],
    searchHistory: [],
    fallback
  });

  if (graphResult?.result) return graphResult.result;

  await audit.record("qa.agentic.fallback", {
    actor: "Agentic RAG",
    question,
    entryId,
    reason: "agent did not produce final answer",
    searches: graphResult?.searchHistory?.length || 0
  });
  return null;
}

function createQaAgenticGraph({
  state,
  question,
  entryId,
  conversationHistory,
  apiKey,
  getModelConfig,
  normalizeCitations,
  embeddingService,
  vectorStore,
  rerankerService,
  audit,
  appendAuditEvent,
  fetchImpl,
  strategy,
  retrievalTrace,
  maxRounds
}) {
  const QaGraphState = Annotation.Root({
    round: Annotation({ reducer: (_previous, next) => next, default: () => 0 }),
    contexts: Annotation({ reducer: (_previous, next) => next || [], default: () => [] }),
    searchedQueries: Annotation({ reducer: (_previous, next) => next || [], default: () => [] }),
    searchHistory: Annotation({ reducer: (_previous, next) => next || [], default: () => [] }),
    decision: Annotation({ reducer: (_previous, next) => next || null, default: () => null }),
    fallback: Annotation({ reducer: (_previous, next) => next || null, default: () => null }),
    result: Annotation({ reducer: (_previous, next) => next || null, default: () => null }),
    done: Annotation({ reducer: (_previous, next) => Boolean(next), default: () => false })
  });

  async function decideNode(graphState) {
    const round = Math.min(maxRounds, Number(graphState.round || 0) + 1);
    const contexts = dedupeContexts(graphState.contexts || []).slice(0, 10);
    const decision = await callAgenticQaModel({
      question,
      contexts,
      conversationHistory,
      strategy,
      apiKey,
      getModelConfig,
      fetchImpl,
      appendAuditEvent,
      mode: round >= maxRounds ? "final" : "decide"
    });

    if (decision.answer && (decision.status === "enough" || round >= maxRounds || !decision.queries?.length)) {
      const provenanceRequired = requiresExternalEvidence(strategy);
      const provenanceStatus = provenanceRequired
        ? normalizeProvenanceStatus(decision.provenanceStatus)
        : "";
      const citations = normalizeCitations(decision.citations, contexts, {
        externalOnly: provenanceRequired,
        fallbackToContexts: !provenanceRequired
      });
      const answerResult = provenanceRequired && (
        provenanceStatus !== PROVENANCE_STATUS.SUPPORTED
        || !citations.length
      )
        ? buildUnverifiedProvenanceResult({ status: provenanceStatus, engine: "agentic-deepseek" })
        : {
          ok: true,
          engine: "agentic-deepseek",
          answer: decision.answer || graphState.fallback?.answer || "",
          citations,
          ...(provenanceRequired ? { provenanceStatus } : {})
        };
      const interimAudit = buildQaAnswerAudit({
        question,
        answer: answerResult.answer,
        contexts,
        citations: answerResult.citations,
        strategy,
        provenanceStatus: answerResult.provenanceStatus
      });
      if (round < maxRounds && interimAudit.coverage < strategy.minCoverage) {
        const coverageQueries = buildCoverageQueries(question, interimAudit, strategy);
        addRetrievalTraceStep(retrievalTrace, {
          type: "coverage_retry",
          round,
          coverage: interimAudit.coverage,
          missingEvidence: interimAudit.missingEvidence,
          queries: coverageQueries
        });
        return {
          round,
          contexts,
          decision: { ...decision, status: "search", queries: coverageQueries },
          done: false
        };
      }

      await audit.record("qa.agentic.success", {
        actor: "Agentic RAG",
        graph: "LangGraph",
        question,
        entryId,
        rounds: round,
        searches: graphState.searchHistory?.length || 0,
        citations: answerResult.citations.length,
        coverage: interimAudit.coverage,
        warnings: interimAudit.warnings
      });
      return {
        round,
        contexts,
        decision,
        done: true,
        result: {
          ok: true,
          contexts,
          result: answerResult
        }
      };
    }

    return { round, contexts, decision, done: false };
  }

  async function retrieveNode(graphState) {
    const searched = new Set(graphState.searchedQueries || []);
    const queries = normalizeAgenticQueries(graphState.decision?.queries, question)
      .filter((query) => {
        const key = normalizeQueryKey(query);
        if (!key || searched.has(key)) return false;
        searched.add(key);
        return true;
      })
      .slice(0, 3);

    for (const query of queries) addRetrievalTraceQuery(retrievalTrace, query, "agentic 补搜");
    if (!queries.length) return { searchedQueries: Array.from(searched), done: true };

    const retrievedGroups = await Promise.all(queries.map((query) => (
      buildAnswerContexts(state, query, {
        entryId,
        conversationHistory,
        embeddingService,
        vectorStore,
        rerankerService,
        audit,
        appendAuditEvent,
        strategy,
        retrievalTrace
      })
    )));
    const retrieved = retrievedGroups.flat();

    const contexts = await rerankMergedContexts({
      question,
      contexts: dedupeContexts([...(graphState.contexts || []), ...retrieved]),
      rerankerService
    });
    return {
      contexts,
      searchedQueries: Array.from(searched),
      searchHistory: [...(graphState.searchHistory || []), ...queries],
      done: false
    };
  }

  return new StateGraph(QaGraphState)
    .addNode("decide", decideNode)
    .addNode("retrieve", retrieveNode)
    .addEdge(START, "decide")
    .addConditionalEdges("decide", (graphState) => graphState.done ? END : "retrieve")
    .addConditionalEdges("retrieve", (graphState) => graphState.done ? END : "decide")
    .compile();
}

function resolveQaAgenticMaxRounds({ entryId, readRuntimeEnv = () => "" } = {}) {
  const envName = entryId ? "QA_ENTRY_AGENTIC_MAX_ROUNDS" : "QA_AGENTIC_MAX_ROUNDS";
  const fallback = entryId ? 1 : 2;
  return Math.max(1, Math.min(4, Number(readRuntimeEnv(envName) || fallback)));
}

module.exports = {
  answerQuestionWithAgenticRag,
  expandSearchQueriesWithAgenticModel,
  resolveQaAgenticMaxRounds
};
