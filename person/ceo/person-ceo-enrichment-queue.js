"use strict";

const { generateCompanyAliases, normalizeCompanyAliases } = require("../../shared-company/company-alias-utils.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const {
  buildPersonCeoEnrichmentSignature,
  shouldSkipPersonCeoEnrichment
} = require("./person-ceo-enrichment-freshness-service.js");

async function enqueuePersonCeoEnrichmentJobs({
  persons = [],
  company = {},
  enqueuePersistedJob = null,
  appendAuditEvent = async () => {},
  actor = "人物补全",
  nowMs = Date.now()
} = {}) {
  if (typeof enqueuePersistedJob !== "function" || !company?.id) return [];
  const audit = createAuditRecorder(appendAuditEvent);
  const plan = buildPersonCeoEnrichmentJobs({ persons, company, nowMs });
  for (const skipped of plan.skipped) {
    await audit.record("person.ceo_enrichment.skipped_fresh", {
      actor,
      personId: skipped.personId,
      companyId: company.id,
      signature: skipped.signature,
      reason: skipped.reason
    }).catch(() => {});
  }
  const jobs = [];
  for (const planned of plan.jobs) {
    const { id: jobId, personId, companyId, ...job } = planned;
    try {
      const result = await enqueuePersistedJob(jobId, job);
      if (result?.ok === false) continue;
      jobs.push({ jobId, personId, companyId, status: result?.status || "", duplicate: Boolean(result?.duplicate) });
    } catch (error) {
      await audit.record("person.ceo_enrichment.enqueue_failed", {
        actor,
        personId,
        companyId,
        reason: error.message || String(error)
      }).catch(() => {});
    }
  }
  if (jobs.length) {
    await audit.record("person.ceo_enrichment.enqueued", {
      actor,
      companyId: company.id,
      companyName: company.title || "",
      jobs
    }).catch(() => {});
  }
  return jobs;
}

function buildPersonCeoEnrichmentJobs({ persons = [], company = {}, nowMs = Date.now() } = {}) {
  if (!company?.id) return { jobs: [], skipped: [] };
  const companyAliases = Array.from(new Set([
    company.title,
    ...(normalizeCompanyAliases(company.companyAliases || "")),
    ...(normalizeCompanyAliases(company.aliases || "")),
    ...(generateCompanyAliases(company) || [])
  ].map((item) => String(item || "").trim()).filter(Boolean)));
  const jobs = [];
  const skipped = [];
  for (const person of persons || []) {
    if (!person?.id || person.type !== "人物") continue;
    const signature = buildPersonCeoEnrichmentSignature(person, company);
    const freshness = shouldSkipPersonCeoEnrichment(person, signature, { nowMs });
    if (freshness.skip) {
      skipped.push({
        personId: person.id,
        signature: signature.signature,
        reason: freshness.reason
      });
      continue;
    }
    const relation = findPersonCompanyRelation(person, company);
    const role = relation?.role || person.personProfile?.currentTitle || "CEO";
    const jobId = buildPersonCeoEnrichmentJobId(person.id, company.id, signature.signature);
    const payload = {
      personId: person.id,
      personName: person.title || "",
      companyId: company.id,
      companyName: company.title || "",
      companyAliases,
      role,
      mode: "ceo_profile_refresh",
      source: "company-ceo-ingest",
      enrichmentSignature: signature.signature,
      relevantSourceRevision: signature.relevantSourceRevision,
      profileCoverageRevision: signature.profileCoverageRevision
    };
    jobs.push({ id: jobId, type: "person-ceo-enrichment", payload, personId: person.id, companyId: company.id });
  }
  return { jobs, skipped };
}

function findPersonCompanyRelation(person = {}, company = {}) {
  const companyId = String(company.id || "");
  const companyNames = new Set([
    company.title,
    ...(normalizeCompanyAliases(company.companyAliases || "")),
    ...(normalizeCompanyAliases(company.aliases || "")),
    ...(generateCompanyAliases(company) || [])
  ].map((item) => String(item || "").trim()).filter(Boolean));
  return (person.personProfile?.companyRelations || []).find((relation) => (
    relation.companyId === companyId
    || relation.companyEntryId === companyId
    || companyNames.has(String(relation.companyName || "").trim())
    || (relation.companyNames || []).some((name) => companyNames.has(String(name || "").trim()))
  )) || null;
}

function buildPersonCeoEnrichmentJobId(personId = "", companyId = "", signature = "") {
  const suffix = signature ? `_${safeJobIdPart(signature)}` : "";
  return `job_person_enrich_${safeJobIdPart(personId)}_${safeJobIdPart(companyId)}${suffix}`;
}

function safeJobIdPart(value = "") {
  return String(value || "unknown").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "unknown";
}

module.exports = {
  buildPersonCeoEnrichmentJobs,
  enqueuePersonCeoEnrichmentJobs,
  findPersonCompanyRelation,
  buildPersonCeoEnrichmentJobId
};
