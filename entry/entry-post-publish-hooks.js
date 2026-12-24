const { resultFailureMetadata } = require("../shared/result.js");
const { throwIfAborted } = require("../shared/retry.js");
const { syncPersonLinksToCompanies } = require("../person/services/company-people-link-service.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  buildCompanyInvestmentFieldSync
} = require("../company/entry-integration-public.js");
const {
  hasCurrentClassification
} = require("../company/entry-integration-public.js");
const { isSmokeFixtureEntry } = require("../shared/transient-entry-policy.js");

function createEntryPostPublishHooks({
  appendAuditEvent = async () => {},
  classifyCompanyDirectory = async () => null,
  extractCompanyCeoNames = async () => [],
  upsertCeoPersonsForCompany = () => ({ changed: false, persons: [] }),
  syncPersonLinks = syncPersonLinksToCompanies,
  enqueuePersonCeoEnrichmentJobs = async () => [],
  enqueueCompanyDirectoryClassificationRetry = async () => null,
  enqueueCompanyProfileRemediation = async () => null
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function runEntryPostPublishHooks({ state = {}, entry = null, context = {} } = {}) {
    throwIfAborted(context.signal);
    if (!entry?.id) return emptyHookResult();
    if (isSmokeFixtureEntry(entry)) return emptyHookResult();
    if (entry.type === "人物") return runPersonResearchHook({ state, person: entry, context });
    if (entry.type !== "公司") return emptyHookResult();
    if (isUsCompanyEntry(entry)) return emptyHookResult();
    return runCompanyCeoHook({ state, company: entry, context });
  }

  async function runCompanyCeoHook({ state = {}, company = {}, context = {} } = {}) {
    throwIfAborted(context.signal);
    const actor = context.actor || "发布后联动";
    let relatedEntries = [];
    let relatedJobs = [];
    const deferredEffects = [];
    const errors = [];
    if (!context.deferCompanyDirectoryClassification) {
      const classificationResult = await runCompanyDirectoryClassificationHook({
        state,
        company,
        context
      });
      errors.push(...classificationResult.errors);
    }
    if (shouldRunCompanyPeopleHook(context)) try {
      const ceoNames = await extractCompanyCeoNames(company, context);
      throwIfAborted(context.signal);
      const ceoResult = upsertCeoPersonsForCompany(state, company, {
        ceoNames,
        includeTeam: false
      });
      relatedEntries = Array.isArray(ceoResult?.persons) ? ceoResult.persons : [];
      for (const person of relatedEntries) {
        throwIfAborted(context.signal);
        syncPersonLinks(state, person, { now: new Date().toISOString() });
      }
      throwIfAborted(context.signal);
      if (context.deferExternalEffects) {
        deferredEffects.push({ kind: "ceo-enrichment", personIds: relatedEntries.map(person => person.id) });
      } else {
        const ceoJobs = await enqueuePersonCeoEnrichmentJobs({ persons: relatedEntries, company, actor });
        relatedJobs = Array.isArray(ceoJobs) ? ceoJobs : [];
      }
    } catch (error) {
      throwIfAborted(context.signal);
      const failure = {
        hook: "company-ceo-person-ingest",
        ...resultFailureMetadata(error),
        reason: error?.message || String(error)
      };
      await audit.record("entry.post_publish_hook.failed", {
        actor,
        entryId: company.id || "",
        title: company.title || "",
        ...failure
      }).catch(() => {});
      errors.push(failure);
      if (context.deferExternalEffects && context.radarBusinessTaskId && failure.retryable !== false) deferredEffects.push({
        kind: "ceo-recovery",
        initialFailure: {
          code: failure.code || "CEO_EXTRACTION_FAILED",
          error: failure.reason,
          retryable: failure.retryable !== false
        }
      });
    }
    try {
      throwIfAborted(context.signal);
      if (context.deferExternalEffects) {
        deferredEffects.push({ kind: "company-remediation", context: deferredRemediationContext(context) });
        return { relatedEntries, relatedJobs, errors, deferredEffects };
      }
      const remediation = await enqueueCompanyProfileRemediation({ entry: company, actor, context });
      if (remediation?.ok && remediation.jobId) {
        relatedJobs.push({
          jobId: remediation.jobId,
          type: "company-profile-remediation",
          duplicate: Boolean(remediation.duplicate)
        });
      }
      if (remediation?.ok === false) {
        await audit.record("company.profile_v2.remediation_enqueue_failed", {
          actor,
          entryId: company.id || "",
          reason: remediation.error || "任务入队失败"
        }).catch(() => {});
      }
    } catch (error) {
      throwIfAborted(context.signal);
      await audit.record("company.profile_v2.remediation_enqueue_failed", {
        actor,
        entryId: company.id || "",
        reason: error?.message || String(error)
      }).catch(() => {});
    }
    return { relatedEntries, relatedJobs, errors, deferredEffects };
  }

  async function runCompanyDirectoryClassificationHook({ state = {}, company = {}, context = {} } = {}) {
    throwIfAborted(context.signal);
    const actor = context.actor || "发布后联动";
    try {
      if (hasCurrentClassification(company, state.companyTaxonomy || [])) {
        return {
          changed: false,
          pending: false,
          reused: true,
          classification: company.directoryCategoryClassification,
          errors: []
        };
      }
      const classification = await classifyCompanyDirectory(company, state.companyTaxonomy || [], { ...context, actor });
      throwIfAborted(context.signal);
      if (!classification) {
        company.directoryCategoryStatus = "pending";
        const retry = await enqueueCompanyDirectoryClassificationRetry({
          entry: company,
          actor
        });
        await audit.record("company.directory_category_classification.pending", {
          actor,
          companyId: company.id || "",
          companyName: company.title || "",
          retryJobId: retry?.jobId || "",
          reason: retry?.ok
            ? "分类服务不可用或未返回有效主营分类，已保留原投资领域和已发布正文，并进入自动重试"
            : "分类服务不可用或未返回有效主营分类，已保留原投资领域和已发布正文，自动重试入队失败"
        }).catch(() => {});
        return { changed: false, pending: true, errors: [] };
      }
      company.directoryCategoryClassification = classification;
      const sync = buildCompanyInvestmentFieldSync(company, state.companyTaxonomy || []);
      if (!sync) throw new Error("公司目录分类无法同步到投资领域");
      Object.assign(company, sync.entry);
      return {
        changed: sync.changed,
        pending: false,
        classification: company.directoryCategoryClassification,
        errors: []
      };
    } catch (error) {
      throwIfAborted(context.signal);
      const reason = error?.message || String(error);
      await audit.record("entry.post_publish_hook.failed", {
        actor,
        entryId: company.id || "",
        title: company.title || "",
        hook: "company-directory-classification",
        reason
      }).catch(() => {});
      return {
        changed: false,
        pending: true,
        errors: [{ hook: "company-directory-classification", reason }]
      };
    }
  }

  async function runPersonResearchHook({ state = {}, person = {}, context = {} } = {}) {
    throwIfAborted(context.signal);
    const company = resolvePersonCompany(state, person);
    if (!company) return emptyHookResult();
    if (context.deferExternalEffects) return {
      ...emptyHookResult(), deferredEffects: [{ kind: "ceo-enrichment", companyId: company.id, personIds: [person.id] }]
    };
    try {
      const relatedJobs = await enqueuePersonCeoEnrichmentJobs({
        persons: [person],
        company,
        actor: context.actor || "人物发布后补全"
      });
      return { relatedEntries: [], relatedJobs: relatedJobs || [], errors: [] };
    } catch (error) {
      throwIfAborted(context.signal);
      await audit.record("entry.post_publish_hook.failed", {
        actor: context.actor || "人物发布后补全",
        entryId: person.id,
        title: person.title || "",
        hook: "person-deep-research",
        reason: error?.message || String(error)
      }).catch(() => {});
      return { relatedEntries: [], relatedJobs: [], errors: [{ hook: "person-deep-research", reason: error?.message || String(error) }] };
    }
  }

  return {
    runEntryPostPublishHooks,
    runCompanyCeoHook,
    runCompanyDirectoryClassificationHook,
    runPersonResearchHook
  };
}

function deferredRemediationContext(context) {
  const keys = ["actor", "draftId", "entryId", "qualityProfile", "remediationPlan", "targetFields",
    "remediationAttempt", "notBefore", "deferCompanyDirectoryClassification"];
  return { ...Object.fromEntries(keys.filter(key => context[key] !== undefined)
    .map(key => [key, structuredClone(context[key])])), deferExternalEffects: false };
}

function shouldRunCompanyPeopleHook(context = {}) {
  const plan = context.remediationPlan;
  const targets = [
    ...(context.targetFields || []),
    ...(plan?.targetFields || []),
    ...(plan?.targetSections || []).map((section) => `sections.${section}`)
  ].map((value) => String(value || "").toLowerCase());
  if (!plan?.planId && !targets.length) return true;
  return targets.some((value) => (
    value === "leadership.ceo"
    || value.startsWith("leadership.founders")
    || value === "sections.ceo"
    || value === "sections.创始团队"
    || value.endsWith("basicinfo.ceo")
  ));
}

function resolvePersonCompany(state = {}, person = {}) {
  const relations = Array.isArray(person.personProfile?.companyRelations) ? person.personProfile.companyRelations : [];
  const ids = new Set(relations.flatMap((relation) => [relation.companyEntryId, relation.companyId]).filter(Boolean));
  const names = new Set([
    ...(person.personProfile?.currentCompanies || []),
    ...relations.map((relation) => relation.companyName)
  ].map((value) => String(value || "").trim()).filter(Boolean));
  return (state.entries || []).find((entry) => (
    entry?.type === "公司"
    && (ids.has(entry.id) || names.has(String(entry.title || "").trim()))
  )) || null;
}

function emptyHookResult() {
  return { relatedEntries: [], relatedJobs: [], errors: [] };
}

function isUsCompanyEntry(entry = {}) {
  if (entry.type === "US公司") return true;
  if (entry.__usCompanyEntryLike || entry.usCompanyNative || entry.usCompanyRadar) return true;
  const markers = [
    entry.origin,
    entry.channel,
    entry.sourceType,
    entry.jobOrigin,
    entry.uploader
  ].map((value) => String(value || "").toLowerCase());
  if (markers.some((value) => value.includes("us_company") || value.includes("us公司") || value.includes("us雷达"))) return true;
  const tags = Array.isArray(entry.tags) ? entry.tags : [];
  return tags.some((tag) => {
    const value = String(tag || "").toLowerCase();
    return value === "us" || value.includes("us雷达") || value.includes("us公司");
  });
}

module.exports = { createEntryPostPublishHooks, isUsCompanyEntry, shouldRunCompanyPeopleHook };
