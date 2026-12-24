const { Result } = require("../../shared/result.js");
const { create: createPersonFactModel } = require("../model/person-fact-model.js");
const { createPersonEntryUpdateService } = require("./person-entry-update-service.js");
const { syncPersonLinksToCompanies } = require("./company-people-link-service.js");
const { createLocalPersonSourceEnrichmentStateAdapter } = require("../../storage/local/person-source-enrichment-state-adapter.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const { createPersonEnrichmentCandidateBuilder } = require("./person-enrichment-candidate-builder.js");
const { createPersonManualEnrichmentPipeline } = require("./person-manual-enrichment-pipeline.js");
const { createPersonFactMutationService } = require("./person-fact-mutation-service.js");
const { enqueuePersonCeoEnrichmentJobs } = require("../ceo/person-ceo-enrichment-queue.js");

function createPersonEnrichmentService({
  readState,
  writeState,
  readClientState = null,
  appendAuditEvent = async () => {},
  syncPersonLinks = syncPersonLinksToCompanies,
  personSourceEnrichmentStateAdapter = null,
  enqueuePersistedJob = null,
  now = () => new Date().toISOString(),
  id = stableId
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const factModel = createPersonFactModel({ now, id });
  const entryUpdateService = createPersonEntryUpdateService({ factModel, now, id });
  const candidateBuilder = createPersonEnrichmentCandidateBuilder({ factModel, now, id });
  const manualEnrichmentPipeline = createPersonManualEnrichmentPipeline({ factModel });
  const stateAdapter = personSourceEnrichmentStateAdapter || createLocalPersonSourceEnrichmentStateAdapter({
    readState,
    writeState,
    readClientState,
    appendAuditEvent,
    syncPersonLinks,
    now
  });
  const factMutationService = createPersonFactMutationService({
    stateAdapter,
    factModel,
    audit,
    now,
    id
  });

  async function createEnrichmentJob(payload = {}) {
    const entryId = String(payload.entryId || payload.personId || "").trim();
    const mode = String(payload.mode || "manual_text").trim();
    const mutation = await readPersonMutation(entryId);
    if (!mutation.entry) return Result.fail("Person entry not found", { state: await responseState(mutation.state) });
    if (mutation.entry.type !== "人物") return Result.fail("Entry is not a person", { state: await responseState(mutation.state) });
    if (["search", "research_plan"].includes(mode)) {
      const queued = await enqueueDeepResearchIfPossible(mutation, payload);
      if (queued) return queued;
    }

    const job = buildJob(mutation.entry, payload, mode);
    let candidateResult = { evidence: [], facts: [] };
    if (mode === "manual_url" && !String(payload.text || payload.content || payload.excerpt || "").trim() && String(payload.url || "").trim()) {
      candidateResult = candidateBuilder.buildUrlOnlyCandidate(mutation.entry, payload);
      job.status = "candidate_ready";
      job.result = summarizeCandidateResult(candidateResult);
    } else if (mode === "manual_text" || mode === "manual_url") {
      candidateResult = manualEnrichmentPipeline.run(mutation.entry, payload, mode);
      job.status = "candidate_ready";
      job.result = summarizeCandidateResult(candidateResult);
    } else if (mode === "search") {
      candidateResult = candidateBuilder.buildSearchCandidateSources(mutation.entry);
      job.status = "candidate_ready";
      job.result = summarizeCandidateResult(candidateResult);
    } else if (mode === "research_plan") {
      candidateResult = candidateBuilder.buildResearchPlanCandidateSources(mutation.entry);
      job.status = "candidate_ready";
      job.result = {
        ...summarizeCandidateResult(candidateResult),
        plan: candidateBuilder.buildPersonResearchPlan(mutation.entry)
      };
    } else {
      return Result.fail("Unsupported person enrichment mode", { state: await responseState(mutation.state) });
    }

    applyCandidates(mutation.entry, candidateResult, job);
    await writePersonMutation(mutation, {
      actor: payload.actor || "人物补全",
      reason: `人物资料补全：${mode}`,
      source: "person_enrichment",
      auditType: "person.enrichment.job_committed"
    });
    await audit.record("person.enrichment.job", {
      actor: payload.actor || "人物补全",
      entryId: mutation.entry.id,
      mode,
      facts: candidateResult.facts.length,
      evidence: candidateResult.evidence.length
    });
    return { ok: true, entryId: mutation.entry.id, job, state: await responseState(mutation.state) };
  }

  function applyCandidates(entry, candidateResult, job) {
    entryUpdateService.applyPersonSourceCandidates(entry, candidateResult, job);
  }

  async function readPersonMutation(entryId) {
    return stateAdapter.readPersonMutation(entryId);
  }

  async function writePersonMutation(mutation, options) {
    return stateAdapter.writePersonMutation(mutation, options);
  }

  async function responseState(fallbackState = null) {
    return stateAdapter.readResponseState(fallbackState);
  }

  async function enqueueDeepResearchIfPossible(mutation, payload = {}) {
    if (typeof enqueuePersistedJob !== "function") return null;
    const company = resolvePersonCompany(mutation.state, mutation.entry);
    if (!company) return null;
    const jobs = await enqueuePersonCeoEnrichmentJobs({
      persons: [mutation.entry],
      company,
      enqueuePersistedJob,
      appendAuditEvent,
      actor: payload.actor || "人物补全"
    });
    if (!jobs.length) return null;
    return {
      ok: true,
      entryId: mutation.entry.id,
      queued: true,
      job: {
        id: jobs[0].jobId,
        entryId: mutation.entry.id,
        mode: "person_deep_research",
        status: jobs[0].status || "queued"
      },
      state: await responseState(mutation.state)
    };
  }

  return {
    createEnrichmentJob,
    ...factMutationService,
    buildPersonSearchQueries: candidateBuilder.buildPersonSearchQueries,
    buildPersonResearchPlan: candidateBuilder.buildPersonResearchPlan
  };
}

function resolvePersonCompany(state = {}, person = {}) {
  const relations = Array.isArray(person.personProfile?.companyRelations)
    ? person.personProfile.companyRelations
    : [];
  const companyIds = new Set(relations.flatMap((relation) => [
    relation.companyEntryId,
    relation.companyId
  ]).map((value) => String(value || "").trim()).filter(Boolean));
  const companyNames = new Set([
    ...(person.personProfile?.currentCompanies || []),
    ...relations.map((relation) => relation.companyName)
  ].map((value) => String(value || "").trim()).filter(Boolean));
  return (state.entries || []).find((entry) => (
    entry?.type === "公司"
    && (companyIds.has(entry.id) || companyNames.has(String(entry.title || "").trim()))
  )) || null;
}

function buildJob(entry, payload, mode) {
  const time = new Date().toISOString();
  return {
    id: stableId("person_job", [entry.id, mode, payload.url, payload.text, time]),
    entryId: entry.id,
    mode,
    status: "running",
    createdAt: time,
    updatedAt: time,
    actor: payload.actor || "当前用户",
    input: {
      url: payload.url || "",
      title: payload.title || "",
      sourceType: payload.sourceType || "",
      textLength: String(payload.text || payload.content || "").length
    }
  };
}

function summarizeCandidateResult(result = {}) {
  return {
    evidenceCount: (result.evidence || []).length,
    factCount: (result.facts || []).length,
    pendingFactCount: (result.facts || []).filter((fact) => fact.status === "pending").length,
    conflictedFactCount: (result.conflicted || []).length,
    skippedFactCount: (result.skipped || []).length
  };
}

function stableId(prefix, parts = []) {
  const text = parts.map((item) => String(item || "")).join("|");
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  return `${prefix}_${Math.abs(hash).toString(36)}`;
}

module.exports = { createPersonEnrichmentService };
