const { resolveQuestionCompanyEntry } = require("./company-resolver.js");
const {
  inferContextMethod,
  inferContextSourceType
} = require("./result-finalizer.js");
const {
  addRetrievalTraceQuery,
  addRetrievalTraceStep,
  buildEntryQaContextCacheKey,
  buildQaRetrievalStrategy,
  dedupeContexts,
  readEntryQaContextCache,
  writeEntryQaContextCache
} = require("./retrieval-strategy.js");
const {
  DEFAULT_RRF_K,
  fuseContextRankings
} = require("./context-rank-fusion.js");
const {
  buildArchiveKeywordContexts,
  buildSourceKeywordContexts
} = require("./source-contexts.js");
const {
  buildSecondPassKeywordContexts,
  buildSectionKeywordContexts
} = require("./section-contexts.js");
const {
  buildVectorContexts,
  normalizeRetrievalQueries
} = require("./vector-contexts.js");

const RRF_CANDIDATE_LIMIT = 20;

async function buildAnswerContexts(state, question, options = {}) {
  const explicitlyScopedEntry = options.entryId
    ? state.entries.find((entry) => entry.id === options.entryId && entry.status === "已发布")
    : null;
  const resolvedEntry = explicitlyScopedEntry || resolveQuestionCompanyEntry(state, question, options.conversationHistory || []);
  const scopedEntry = resolvedEntry || null;
  const entries = scopedEntry
    ? [scopedEntry]
    : state.entries.filter((entry) => entry.status === "已发布");
  const sourceIds = Array.from(new Set(entries.flatMap((entry) => entry.sourceIds || [])));
  const strategy = options.strategy || buildQaRetrievalStrategy(question);
  const retrievalQueries = normalizeRetrievalQueries(question, [...(options.searchQueries || []), ...(strategy.keywords || [])]);
  const retrievalText = retrievalQueries.join(" ");
  const cacheKey = scopedEntry && options.contextCache
    ? buildEntryQaContextCacheKey(scopedEntry, retrievalQueries, strategy)
    : "";
  const cachedContexts = cacheKey ? readEntryQaContextCache(options.contextCache, cacheKey) : null;
  if (cachedContexts) {
    addRetrievalTraceStep(options.retrievalTrace, {
      type: "retrieve_cache",
      entryId: scopedEntry.id,
      contexts: cachedContexts.length
    });
    return cachedContexts;
  }
  addRetrievalTraceQuery(options.retrievalTrace, question, "用户问题");
  for (const query of options.searchQueries || []) addRetrievalTraceQuery(options.retrievalTrace, query, "agentic 扩展");
  if (resolvedEntry && !explicitlyScopedEntry) {
    addRetrievalTraceStep(options.retrievalTrace, {
      type: "company_scope",
      entryId: resolvedEntry.id,
      entryTitle: resolvedEntry.title,
      reason: "question_company_match"
    });
  }
  const [
    vectorContexts,
    archiveContexts,
    sourceKeywordContexts,
    sectionContexts
  ] = await Promise.all([
    strategy.methods.includes("vector")
      ? buildVectorContexts(scopedEntry, question, {
        ...options,
        searchQueries: retrievalQueries,
        strategy,
        sourceIds,
        sourceRecords: state.sources
      })
      : [],
    scopedEntry && strategy.methods.includes("archive")
      ? Promise.resolve(buildArchiveKeywordContexts(scopedEntry, state, retrievalText, sourceIds, strategy))
      : [],
    scopedEntry && strategy.methods.includes("sourceKeyword")
      ? Promise.resolve(buildSourceKeywordContexts(scopedEntry, state, retrievalText, sourceIds, { strategy }))
      : [],
    scopedEntry && strategy.methods.includes("section")
      ? Promise.resolve(buildSectionKeywordContexts(scopedEntry, state, retrievalText, sourceIds, strategy))
      : []
  ]);
  const secondPassContexts = scopedEntry && !archiveContexts.length && !sourceKeywordContexts.length && !vectorContexts.length
    ? buildSecondPassKeywordContexts(scopedEntry, state, retrievalText, sourceIds)
    : [];
  if (secondPassContexts.length) {
    await options.audit.record("qa.retrieve.second_pass", {
      actor: "QA",
      entryId: scopedEntry.id,
      question,
      contexts: secondPassContexts.length
    });
  }
  const terms = retrievalText.toLowerCase().split(/\s+/).filter(Boolean);
  const entryContexts = buildEntryContexts({ entries, scopedEntry, question, terms });
  const rankings = [
    ["section", sectionContexts],
    ["sourceKeyword", sourceKeywordContexts],
    ["archive", archiveContexts],
    ["secondPass", secondPassContexts],
    ["vector", vectorContexts],
    ["wiki", entryContexts]
  ].map(([method, contexts]) => ({
    method,
    contexts: contexts.map(normalizeContextForFusion)
  }));
  const merged = fuseContextRankings(rankings, {
    k: DEFAULT_RRF_K,
    sourcePriority: strategy.sourcePriority
  }).slice(0, RRF_CANDIDATE_LIMIT);
  addRetrievalTraceStep(options.retrievalTrace, {
    type: "retrieve",
    query: question,
    counts: {
      section: sectionContexts.length,
      sourceKeyword: sourceKeywordContexts.length,
      archive: archiveContexts.length,
      secondPass: secondPassContexts.length,
      vector: vectorContexts.length,
      wiki: entryContexts.length
    },
    fusion: {
      mode: "rrf",
      k: DEFAULT_RRF_K,
      candidates: merged.length,
      candidateLimit: RRF_CANDIDATE_LIMIT
    }
  });
  const limit = scopedEntry ? 8 : 5;
  const finalContexts = options.rerankerService?.rerank
    ? await options.rerankerService.rerank({
      query: question,
      items: merged,
      textOf: (item) => item.text || "",
      limit
    })
    : merged.slice(0, limit);
  if (cacheKey) writeEntryQaContextCache(options.contextCache, cacheKey, finalContexts);
  return finalContexts;
}

function normalizeContextForFusion(context) {
  return {
    ...context,
    sourceType: context.sourceType || inferContextSourceType(context),
    retrievalMethod: context.retrievalMethod || inferContextMethod(context)
  };
}

function buildEntryContexts({ entries, scopedEntry, question, terms }) {
  return entries
    .map((entry) => {
      const text = [entry.summary, entry.companyIntro, ...Object.values(entry.sections || {})]
        .filter(Boolean)
        .join("\n")
        .slice(0, scopedEntry ? 5000 : 1800);
      const haystack = `${entry.title} ${entry.type} ${entry.summary} ${text}`.toLowerCase();
      const score = terms.reduce((sum, term) => sum + (haystack.includes(term) ? 2 : 0), 0) + (haystack.includes(question.toLowerCase()) ? 4 : 0);
      return {
        id: entry.id,
        entryTitle: entry.title,
        sourceId: "",
        sourceTitle: "Wiki条目正文",
        url: "",
        retrievalMethod: "wiki",
        sourceType: "wiki",
        externalEvidence: false,
        text,
        score
      };
    })
    .filter((context) => scopedEntry || Number(context.score || 0) > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

async function rerankMergedContexts({ question, contexts, rerankerService }) {
  const limit = 10;
  if (!contexts.length) return [];
  if (!rerankerService?.rerank) return contexts.slice(0, limit);
  return rerankerService.rerank({
    query: question,
    items: contexts,
    textOf: (item) => item.text || "",
    limit
  });
}

module.exports = {
  buildAnswerContexts,
  dedupeContexts,
  rerankMergedContexts
};
