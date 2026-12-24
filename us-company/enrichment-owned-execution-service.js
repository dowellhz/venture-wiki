"use strict";

const { applyExistingCompanyMatch } = require("./existing-company-match-service.js");
const { US_COMPANY_SEARCH_STRATEGY_VERSION } = require("./search-query-builder.js");
const { runEnrichmentWithTimeout } = require("./enrichment-time-budget.js");
const {
  createUsCompanyEnrichmentSearchCheckpointService
} = require("./enrichment-search-checkpoint-service.js");
const {
  applyCandidateEnrichmentCheckpoint,
  completeCandidateEnrichment,
  failCandidateEnrichment
} = require("./candidate-enrichment-lifecycle.js");

function createUsCompanyOwnedEnrichmentRunner({
  enrichmentService,
  prepareEnrichmentExecution = null,
  getSearchRuntimeRevision = () => "unconfigured",
  now = () => new Date().toISOString()
} = {}) {
  async function run(target, entries, config, context = {}) {
    const execution = await prepareExecution(target);
    const durableContext = buildDurableContext(execution, context);
    try {
      const result = applyExistingCompanyMatch(completeCandidateEnrichment(
        await runEnrichmentWithTimeout(enrichmentService, target, config, { context: durableContext }),
        { now: now() }
      ), entries, config);
      return execution ? commit(execution, result, "US enrichment result was not confirmed") : result;
    } catch (error) {
      context.signal?.throwIfAborted();
      if (isPersistenceBoundaryError(error)) throw error;
      const failed = failUsCompanyEnrichment(
        execution?.currentCandidate?.() || target,
        error,
        config,
        now()
      );
      return execution ? commit(execution, failed, "US enrichment failure checkpoint was not confirmed") : failed;
    }
  }

  async function prepareExecution(target) {
    if (!prepareEnrichmentExecution) return null;
    const prepared = await prepareEnrichmentExecution(target);
    if (!prepared?.ok) throw resultError(prepared, "US enrichment execution preparation failed");
    return prepared;
  }

  function buildDurableContext(execution, context) {
    if (!execution) return context;
    const durableContext = {
      ...context,
      ...execution.context,
      onEnrichmentCheckpoint: async (checkpoint) => {
        const saved = await execution.saveEnrichmentCheckpoint(checkpoint);
        if (!saved?.ok) throw resultError(saved, "US enrichment checkpoint was not confirmed");
        await context.onEnrichmentCheckpoint?.(checkpoint);
      }
    };
    durableContext.checkpoint = async (patch = {}) => {
      const saved = await execution.context.checkpoint(patch);
      if (saved?.ok) {
        durableContext.checkpointData = {
          ...(durableContext.checkpointData || {}),
          ...structuredClone(patch)
        };
      }
      return saved;
    };
    const searchCheckpoint = createUsCompanyEnrichmentSearchCheckpointService({
      context: durableContext,
      taskId: durableContext.radarBusinessTaskId,
      searchRuntimeRevision: getSearchRuntimeRevision(),
      now
    });
    return { ...durableContext, searchCheckpoint: { run: searchCheckpoint.run } };
  }

  return { run };
}

async function commit(execution, candidate, errorMessage) {
  const saved = await execution.commit(candidate);
  if (!saved?.ok) throw resultError(saved, errorMessage);
  return saved.candidate || candidate;
}

function failUsCompanyEnrichment(candidate = {}, error, config = {}, now = new Date().toISOString()) {
  const checkpointed = applyCandidateEnrichmentCheckpoint(candidate, error?.enrichmentCheckpoint);
  return failCandidateEnrichment({
    ...checkpointed,
    searchStrategyVersion: US_COMPANY_SEARCH_STRATEGY_VERSION
  }, error, {
    now,
    maxAttempts: config.maxEnrichmentAttempts
  });
}

function resultError(result, fallback) {
  return Object.assign(new Error(result?.error || fallback), {
    code: result?.code,
    retryable: result?.retryable !== false
  });
}

function isPersistenceBoundaryError(error) {
  return /^(US_ENRICHMENT_|US_CANDIDATE_REVISION_CONFLICT|MODEL_BUDGET_STORAGE_)/.test(String(error?.code || ""));
}

module.exports = {
  createUsCompanyOwnedEnrichmentRunner,
  failUsCompanyEnrichment,
  isPersistenceBoundaryError
};
