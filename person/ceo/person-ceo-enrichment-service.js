const { Result } = require("../../shared/result.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const { create: createPersonFactModel } = require("../model/person-fact-model.js");
const { buildPersonSearchNames } = require("../research/person-research-plan-service.js");
const { createPersonEntryUpdateService } = require("../services/person-entry-update-service.js");
const { syncPersonLinksToCompanies } = require("../services/company-people-link-service.js");
const { createPersonPublicEnrichmentService } = require("../research/person-public-enrichment-service.js");
const {
  buildPersonCompanyQueries,
  buildPersonQueryPlan,
  buildRelaxedPersonCompanyQueries,
  filterPersonCompanyPages,
  pageMatchesPersonCompany
} = require("./person-ceo-public-pages.js");
const {
  cleanRawFactsWithAi
} = require("./person-ceo-fact-extraction-service.js");
const { createLocalPersonCeoEnrichmentStateAdapter } = require("../../storage/local/person-ceo-enrichment-state-adapter.js");
const {
  buildPersonTraceProgress,
  reportPersonProgress
} = require("./person-ceo-progress.js");
const {
  buildCompanyNames,
  buildPayloadCompany,
  ensureCollections,
  markEnrichmentFailure,
  markEnrichmentState,
  stableId
} = require("./person-ceo-job-state.js");
const {
  buildPersonCeoEnrichmentSignature,
  shouldSkipPersonCeoEnrichment
} = require("./person-ceo-enrichment-freshness-service.js");
const {
  createPersonCeoEnrichmentCheckpointService
} = require("./person-ceo-enrichment-checkpoint-service.js");
const {
  executePersonCeoResearchStages
} = require("./person-ceo-research-execution-service.js");

function createPersonCeoEnrichmentService({
  readState,
  writeState,
  crawlerService = null,
  personFactCleaner = null,
  appendAuditEvent = async () => {},
  getModelConfig = () => ({}),
  getSearchRuntimeRevision = () => "unconfigured",
  recordEntryVersionFromState = async () => null,
  syncPersonLinks = syncPersonLinksToCompanies,
  personCeoEnrichmentStateAdapter = null,
  now = () => new Date().toISOString(),
  id = stableId,
  minParsedTextLength = 20
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const factModel = createPersonFactModel({ now, id });
  const publicEnrichmentService = createPersonPublicEnrichmentService({
    crawlerService,
    minParsedTextLength
  });
  const stateAdapter = personCeoEnrichmentStateAdapter || createLocalPersonCeoEnrichmentStateAdapter({
    readState,
    writeState,
    appendAuditEvent,
    syncPersonLinks,
    now
  });
  const runtime = {
    stateAdapter,
    publicEnrichmentService,
    factModel,
    personFactCleaner,
    audit,
    appendAuditEvent,
    getModelConfig,
    getSearchRuntimeRevision,
    recordEntryVersionFromState,
    now,
    id
  };
  return {
    enrichPersonFromJob: (payload, context) => enrichPersonFromJob(runtime, payload, context)
  };
}

async function enrichPersonFromJob(runtime, payload = {}, context = {}) {
  const { stateAdapter, audit, now } = runtime;
  const personId = String(payload.personId || "").trim();
  const companyId = String(payload.companyId || "").trim();
  if (!personId || !companyId) return Result.fail("personId and companyId are required");
  if (!hasStateAdapterAccess(stateAdapter)) return Result.fail("state access unavailable");

  const state = await stateAdapter.readStateForStart({ personId, companyId });
  ensureCollections(state);
  const personIndex = state.entries.findIndex((entry) => entry?.id === personId && entry.type === "人物");
  const company = state.entries.find((entry) => entry?.id === companyId && entry.type === "公司") || buildPayloadCompany(payload);
  if (personIndex < 0) return Result.fail("Person entry not found");
  if (!company?.id) return Result.fail("Company entry not found");

  const person = state.entries[personIndex];
  const currentSignature = buildPersonCeoEnrichmentSignature(person, company);
  const freshness = shouldSkipPersonCeoEnrichment(person, currentSignature);
  if (freshness.skip && (!payload.enrichmentSignature || payload.enrichmentSignature === currentSignature.signature)) {
    await audit.record("person.ceo_enrichment.skipped_fresh", {
      actor: "人物 CEO 补全队列",
      personId,
      companyId,
      signature: currentSignature.signature,
      reason: freshness.reason
    }).catch(() => {});
    return Result.ok({
      status: "skipped",
      reason: freshness.reason,
      personId,
      companyId,
      queries: 0,
      pages: 0,
      usablePages: 0
    });
  }
  const companyAliases = buildCompanyNames(company, payload.companyAliases);
  const personName = String(payload.personName || person.title || "").trim();
  if (!personName || !companyAliases.length) return Result.fail("Missing person or company search context");
  const personNames = buildPersonSearchNames(person, personName);
  const companyName = String(company.title || payload.companyName || "").trim();
  const role = payload.role || person.personProfile?.currentTitle || "CEO";

  const checkpoint = createPersonCeoEnrichmentCheckpointService({
    context,
    taskId: payload.jobId || context.jobId || stableId("person_ceo", [personId, companyId]),
    inputRevision: currentSignature.signature,
    modelRevision: resolveModelRevision(runtime.getModelConfig()),
    searchRuntimeRevision: runtime.getSearchRuntimeRevision(),
    now
  });
  return runPersonCeoEnrichment(runtime, {
    state, person, company, payload, personId, companyId, personName, personNames,
    companyName, companyAliases, role, checkpoint
  }, context);
}

function resolveModelRevision(config = {}) {
  return [config.provider, config.model].map((value) => String(value || "").trim()).filter(Boolean).join(":")
    || "unconfigured";
}

async function runPersonCeoEnrichment(runtime, input, context) {
  const { stateAdapter, audit, recordEntryVersionFromState, now } = runtime;
  const {
    state, person, payload, personId, companyId, personName, companyName, checkpoint
  } = input;
  try {
    markEnrichmentState(person, "enriching", payload, { now });
    await stateAdapter.writeStartedState(state, { personId, companyId });
    reportPersonProgress(context, buildPersonTraceProgress({
      stage: "person-enrichment-started",
      stageIndex: 1,
      status: "running",
      message: `开始生成「${personName}」人物资料。`,
      personId,
      personName,
      companyId,
      companyName,
      mode: payload.mode || "ceo_profile_refresh"
    }));

    const research = await executePersonCeoResearchStages({
      ...runtime,
      ...input,
      context
    });
    const latest = await stateAdapter.readLatestState({ personId, companyId });
    ensureCollections(latest);
    const latestIndex = latest.entries.findIndex((entry) => entry?.id === personId && entry.type === "人物");
    if (latestIndex < 0) throw new Error("Person entry disappeared during enrichment");
    const latestPerson = latest.entries[latestIndex];
    let candidateResult = checkpoint.restoreArtifact("cleanedCandidateResult", "facts_cleaned");
    if (!candidateResult) {
      candidateResult = await prepareCleanedCandidateResult(runtime, {
        ...input,
        latestPerson,
        candidateResult: research.candidateResult,
        context
      });
      await checkpoint.save("facts_cleaned", { cleanedCandidateResult: candidateResult });
    }
    latest.entries[latestIndex] = applyEnrichmentResult(latestPerson, candidateResult, {
      payload,
      status: "enriched",
      now,
      queries: research.executedQueries,
      usablePages: research.usablePages,
      researchPlan: research.executedResearchPlan,
      existingFacts: []
    });
    await stateAdapter.writeCompletedState(latest, latest.entries[latestIndex], { personId, companyId });
    await recordEntryVersionFromState(personId, {
      actor: "人物 CEO 补全队列",
      reason: research.usablePages.length ? "人物 CEO 公开资料补全" : "人物 CEO 公开资料补全无有效命中",
      source: "person_ceo_enrichment",
      state: latest
    }).catch(() => null);
    const result = buildCompletedResult({ personId, companyId, research, candidateResult });
    await recordCompletedEnrichment(audit, result, research);
    await checkpoint.save("completed", { result }).catch((error) => (
      audit.record("person.ceo_enrichment.checkpoint_failed", {
        actor: "人物 CEO 补全队列", personId, companyId, reason: error.message
      }).catch(() => {})
    ));
    return Result.ok(result);
  } catch (error) {
    return retainFailedPersonEnrichment(runtime, input, error);
  }
}

async function prepareCleanedCandidateResult(runtime, input) {
  const { factModel, personFactCleaner, appendAuditEvent } = runtime;
  const { latestPerson, candidateResult, personId, personName, companyName, context } = input;
  const evidence = factModel.mergeEvidence([], [
    ...(latestPerson.evidence || []),
    ...(candidateResult.evidence || [])
  ]);
  const rawFacts = factModel.mergeFacts([], [
    ...(latestPerson.personFacts || []),
    ...(candidateResult.facts || [])
  ]);
  const facts = factModel.mergeFacts([], await cleanRawFactsWithAi({
    personFactCleaner,
    personId,
    rawFacts,
    evidence,
    personName,
    companyName,
    appendAuditEvent,
    context
  }));
  return { ...candidateResult, evidence, facts };
}

function buildCompletedResult({ personId, companyId, research, candidateResult }) {
  const lowCoverage = candidateResult.facts.length <= 2;
  return {
    personId,
    companyId,
    queries: research.executedQueryCount,
    pages: research.publicPages.length,
    usablePages: research.usablePages.length,
    durationMs: Number(research.publicInfo.durationMs || 0),
    stopReason: research.publicInfo.stopReason || "",
    rounds: research.executedRounds,
    evidence: candidateResult.evidence.length,
    facts: candidateResult.facts.length,
    lowCoverage,
    coverageStatus: lowCoverage ? "low_coverage" : "published",
    skipped: candidateResult.skipped.length,
    conflicted: candidateResult.conflicted.length
  };
}

async function recordCompletedEnrichment(audit, result, research) {
  await audit.record("person.ceo_enrichment.completed", {
    actor: "人物 CEO 补全队列",
    ...result,
    rounds: research.executedRounds
  }).catch(() => {});
}

async function retainFailedPersonEnrichment(runtime, input, error) {
  const { stateAdapter, audit, now } = runtime;
  const { payload, personId, companyId, checkpoint } = input;
  const previousNextStep = checkpoint.current().nextStep || "retry";
  const retryCount = Number(checkpoint.current().retryCount || 0) + 1;
  await checkpoint.saveFailure(error, { retryCount, nextStep: previousNextStep }).catch(() => {});
  let retained = false;
  try {
    const latest = await stateAdapter.readLatestState({ personId, companyId });
    ensureCollections(latest);
    const person = latest.entries.find((entry) => entry?.id === personId && entry.type === "人物");
    if (person) {
      markEnrichmentFailure(person, payload, error, { checkpoint: checkpoint.current(), now });
      const writeFailedState = stateAdapter.writeFailedState || stateAdapter.writeCompletedState;
      await writeFailedState(latest, person, { personId, companyId });
      retained = true;
    }
  } catch (persistenceError) {
    await audit.record("person.ceo_enrichment.failure_state_write_failed", {
      actor: "人物 CEO 补全队列",
      personId,
      companyId,
      reason: persistenceError.message || String(persistenceError)
    }).catch(() => {});
  }
  await audit.record("person.ceo_enrichment.failed", {
    actor: "人物 CEO 补全队列",
    personId,
    companyId,
    reason: error.message || String(error),
    retryCount,
    retainedContent: retained,
    nextStep: previousNextStep
  }).catch(() => {});
  return Result.fail(error, {
    personId,
    companyId,
    retryable: true,
    retainedContent: retained,
    checkpointStage: checkpoint.current().stage,
    nextStep: previousNextStep
  });
}

function applyEnrichmentResult(person = {}, result = {}, { payload = {}, status = "enriched", now = () => new Date().toISOString(), queries = [], usablePages = [], researchPlan = null, existingFacts = null } = {}) {
  return createPersonEntryUpdateService({ now, id: stableId }).applyPersonCeoEnrichmentResult(person, result, {
    payload,
    status,
    queries,
    usablePages,
    researchPlan,
    existingFacts
  });
}

function hasStateAdapterAccess(adapter = {}) {
  return Boolean(adapter)
    && (typeof adapter.hasStateAccess !== "function" || adapter.hasStateAccess())
    && typeof adapter.readStateForStart === "function"
    && typeof adapter.writeStartedState === "function"
    && typeof adapter.readLatestState === "function"
    && typeof adapter.writeCompletedState === "function";
}

module.exports = {
  createPersonCeoEnrichmentService,
  buildPersonCompanyQueries,
  buildPersonQueryPlan,
  buildRelaxedPersonCompanyQueries,
  pageMatchesPersonCompany,
  filterPersonCompanyPages
};
