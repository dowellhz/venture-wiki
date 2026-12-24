"use strict";
const { createProfileExecutionRequest } = require("../shared/profile-execution-context.js");

const { Result } = require("../shared/result.js");
const { createUsCompanyPublishPipelineService } = require("./publish-pipeline-service.js");
const { classifyUsCompanySource } = require("./source-classifier.js");
const { buildUsCompanyRecord } = require("./profile-builder.js");
const { ENTRY_STATES } = require("../entry/entry-state-machine.js");
const { buildUsCompanyVersionSnapshot } = require("./funding/funding-version-service.js");
const { createUsCompanyDirectoryClassificationService } = require("./directory-classification-service.js");
const { projectUsCompanyInvestmentField } = require("./investment-field-service.js");
const {
  SOURCE_URL_QUERY_POLICY,
  sourceUrlComparisonKey
} = require("../shared/source-url-identity.js");

const SOURCE_COMPARISON_OPTIONS = Object.freeze({ queryPolicy: SOURCE_URL_QUERY_POLICY.DISCARD });
const {
  createUsCompanyFundingParticipantReviewService
} = require("./funding/funding-participant-review-service.js");
const {
  applySourceCorrectionExclusions,
  collectSourceCorrectionExcludedUrls
} = require("./source-correction-exclusion-service.js");
const { createEvidenceBundleArtifact } = require("../research/evidence-bundle.js");

function createUsCompanyIngestService({
  usCompanyStore = null,
  profileService = null,
  profileSourceCompletionService = null,
  fundingParticipantReviewService = null,
  classifyCompanyDirectory = null,
  enqueueRelationProjection = null,
  appendAuditEvent = async () => {},
  resolveEntityBeforeCreate = null,
  projectPublishedIdentity = null,
  companyProfileV2Options = {},
  runPublishPipeline = null,
  pipelineConfig = {}
} = {}) {
  const directoryClassificationService = createUsCompanyDirectoryClassificationService({ classifyCompanyDirectory });
  const participantReviewService = fundingParticipantReviewService
    || createUsCompanyFundingParticipantReviewService();

  const publishPipeline = runPublishPipeline || createUsCompanyPublishPipelineService({
    store: usCompanyStore, getModelRevision: () => profileService?.getRevision?.() || "injected-profile-v1",
    config: pipelineConfig
  }).run;

  async function publishCandidate(candidate = {}, meta = {}) {
    meta.signal?.throwIfAborted();
    const companyId = buildNativeCompanyId(candidate, meta);
    if (!companyId) return Result.fail("US candidate required");
    if (!usCompanyStore?.commitUsCompanyPublish) return Result.fail("US company atomic publish store required");
    const identityResolution = await resolveUsCompanyIdentityBeforeCreate({
      candidate,
      companyId,
      resolveEntityBeforeCreate
    });
    if (!identityResolution.ok) return identityResolution;
    const now = meta.updatedAt || new Date().toISOString();
    const publishResult = await publishPipeline({ candidate: { ...candidate, id: companyId }, meta, steps: [
      { name: "sources", version: "1", run: async ({ signal }) => {
        const initial = applySourceCorrectionExclusions(candidate).company;
        const provisional = buildCandidateSources(initial, companyId, now);
        const completed = await completeProfileSources(initial, provisional, { actor: meta.actor || "US radar", signal });
        const cleaned = applySourceCorrectionExclusions(completed.company || initial, completed.sources || provisional);
        return { sources: cleaned.sources, candidate: { ...cleaned.company, profileSourceCompletion: {
          status: completed.status, reason: completed.reason || "",
          error: completed.ok === false ? completed.error || "" : "",
          addedSources: Number(completed.addedSources || 0), completedAt: completed.completedAt || now
        } } };
      } },
      { name: "evidence", version: "1", run: async ({ artifacts, checkpoint }) => (
        buildUsCompanyEvidenceArtifact({
          candidate: artifacts.sources.candidate,
          sources: artifacts.sources.sources,
          checkpoint,
          now
        })
      ) },
      { name: "profile", version: "1", usesModel: true, run: async ({ artifacts, signal, taskId, progress }) => ({
        candidate: await enhanceCandidate(artifacts.sources.candidate, {
          sources: artifacts.sources.sources, versions: [],
          context: { ...meta, companyId, now, signal, taskId: meta.taskId || taskId, retainGeneratedOnAbort: true, profileProgress: progress }
        }), sources: artifacts.sources.sources, generatedAt: now
      }) },
      { name: "review", version: "1", usesModel: true, run: async ({ artifacts, signal }) => {
        const enhanced = artifacts.profile.candidate;
        const reviewed = await participantReviewService.reviewCandidate(enhanced, {
          sources: buildCandidateSources(enhanced, companyId, now), context: { actor: meta.actor || "US radar", signal }
        });
        return { candidate: sanitizeCandidateSourcesForPublish(reviewed.candidate || enhanced) };
      } },
      { name: "classify", version: "1", usesModel: true, run: async ({ artifacts, signal }) => {
        const sources = buildCandidateSources(artifacts.review.candidate, companyId, now);
        const unclassified = buildCompanyRecord(artifacts.review.candidate, {
          ...meta, companyId, now, sources, companyProfileV2Options
        });
        const directoryCategoryClassification = await directoryClassificationService.classify(unclassified, {
          actor: meta.actor || "US radar", signal, classifiedAt: now, evidenceSourceIds: sources.map((source) => source.id)
        });
        return { company: projectUsCompanyInvestmentField({ ...unclassified, directoryCategoryClassification }), sources };
      } },
      { name: "publish", version: "1", run: async ({ artifacts, signal, lease }) => {
        signal?.throwIfAborted();
        const { company, sources } = artifacts.classify;
        const versions = [{ id: `${companyId}:version_1`, versionNo: 1,
          snapshot: buildUsCompanyVersionSnapshot({ ...company, id: companyId }),
          reason: meta.reason || "US radar native publish", actor: meta.actor || "US radar",
          source: meta.source || "us_company_radar", createdAt: now }];
        const result = await usCompanyStore.commitUsCompanyPublish({ company, sources, versions,
          fundingBundle: { claims: company.fundingClaims || [], canonicalEvents: company.canonicalFundingEvents || [],
            projection: company.fundingProjection || null },
          meta: { ...meta, companyId, updatedAt: now, status: ENTRY_STATES.PUBLISHED, pipelineLease: lease }
        });
        if (!result?.ok) throw Object.assign(new Error(result?.error || "US publish failed"), { code: result?.code });
        return {
          ...result,
          companyTitle: company.title,
          classification: company.directoryCategoryClassification,
          identityCompany: buildIdentityCompanyProjection(company)
        };
      } },
      { name: "identity", version: "1", run: async ({ artifacts }) => {
        if (typeof projectPublishedIdentity !== "function") return { skipped: true };
        const published = artifacts.publish;
        const projected = await projectPublishedIdentity({
          companyId: published.companyId || companyId,
          company: published.identityCompany
        });
        if (projected?.ok === false) throw new Error(projected.error || "US company identity projection failed");
        return projected || { ok: true };
      } }
    ] });
    const directoryCategoryClassification = publishResult.classification || {};
    await appendAuditEvent("us_company.directory_category_classification.applied", {
      actor: meta.actor || "US radar",
      companyId: publishResult.companyId || companyId,
      companyName: publishResult.companyTitle || "",
      method: directoryCategoryClassification.method,
      categories: directoryCategoryClassification.categories
    }).catch(() => {});
    const contentRelations = await enqueuePublishedCompanyRelations(
      publishResult.companyId || companyId,
      {
        actor: meta.actor || "US radar",
        sourceRevision: publishResult.sourceRevision || ""
      }
    );
    return {
      ok: true,
      companyId: publishResult.companyId || companyId,
      sources: Number(publishResult.sources || 0),
      versions: Number(publishResult.versions || 0),
      ...(contentRelations ? { contentRelations } : {})
    };
  }

  return {
    publishCandidate
  };

  async function enhanceCandidate(candidate = {}, context = {}) {
    if (!profileService?.enhanceCandidateProfile) {
      throw new Error("US complex profile service required before publishing");
    }
    const enhanced = await profileService.enhanceCandidateProfile(candidate, createProfileExecutionRequest(context));
    if (!enhanced || typeof enhanced !== "object") {
      throw new Error("US complex profile generation returned empty result");
    }
    return enhanced;
  }

  async function completeProfileSources(candidate = {}, sources = [], context = {}) {
    if (!profileSourceCompletionService?.complete) {
      return Result.ok({
        status: "skipped",
        reason: "source_completion_not_configured",
        company: candidate,
        sources,
        addedSources: 0
      });
    }
    const result = await profileSourceCompletionService.complete({ company: candidate, sources, context });
    return {
      ...result,
      company: result.company || candidate,
      sources: result.sources || sources
    };
  }

  async function enqueuePublishedCompanyRelations(companyId, options) {
    if (typeof enqueueRelationProjection !== "function") return null;
    try {
      return await enqueueRelationProjection(companyId, options);
    } catch (error) {
      const reason = error?.message || String(error);
      await appendAuditEvent("us_company.content_relation_projection.enqueue_failed", {
        actor: options.actor,
        companyId,
        sourceRevision: options.sourceRevision,
        reason,
        retryable: true
      }).catch(() => {});
      return Result.fail(reason, { companyId, retryable: true });
    }
  }
}

function buildUsCompanyEvidenceArtifact({ candidate = {}, sources = [], checkpoint = {}, now }) {
  const claims = [
    ...(Array.isArray(candidate.sourceEvidence) ? candidate.sourceEvidence : []),
    ...(Array.isArray(candidate.fundingClaims) ? candidate.fundingClaims : [])
  ].map((claim) => ({
    text: claim.text || claim.claim || claim.value || claim.excerpt || "",
    domain: claim.domain || claim.field || "company-profile",
    confidence: claim.confidence,
    sourceIds: claim.sourceIds || [],
    sourceUrls: [claim.sourceUrl, ...(claim.sourceUrls || [])].filter(Boolean),
    inference: Boolean(claim.inference)
  })).filter((claim) => claim.text);
  return createEvidenceBundleArtifact({
    inputRevision: checkpoint.inputRevision || "",
    collectedAt: checkpoint.createdAt || now,
    subject: {
      kind: "company",
      id: candidate.id || undefined,
      name: candidate.nameEn || candidate.companyName || candidate.title
    },
    provenance: {
      producer: "overseas-profile",
      strategy: "overseas-english-bing",
      providers: ["bing-direct"],
      designVersion: "us-company-publish-v2",
      promptVersion: checkpoint.promptVersion || "",
      modelRevision: checkpoint.modelRevision || ""
    },
    sources: sources.map((source) => ({
      ...source,
      retrievedAt: source.createdAt || now,
      sourceTrust: source.sourceStrength,
      excerpt: source.text
    })),
    claims,
    completeness: {
      status: sources.length ? "collected" : "empty",
      gaps: sources.length ? [] : ["海外公司来源为空"]
    }
  });
}

async function resolveUsCompanyIdentityBeforeCreate({ candidate, companyId, resolveEntityBeforeCreate }) {
  if (typeof resolveEntityBeforeCreate !== "function") return Result.ok({ skipped: true });
  const resolution = await resolveEntityBeforeCreate({
    entityType: "company",
    name: candidate.nameEn || candidate.companyName || candidate.title,
    aliases: [
      candidate.nameZh,
      ...(Array.isArray(candidate.aliases) ? candidate.aliases : []),
      ...(Array.isArray(candidate.companyAliases) ? candidate.companyAliases : [])
    ],
    scopeKey: "overseas:company-candidate",
    subjectType: "us_radar_candidate",
    subjectId: String(candidate.id || companyId),
    subjectRevision: String(candidate.workflowRevision ?? candidate.revision ?? candidate.updatedAt ?? "unversioned"),
    record: candidate,
    evidence: {
      website: candidate.website || candidate.domain || "",
      sourceUrl: candidate.sourceUrl || "",
      headquarters: candidate.headquarters || ""
    }
  });
  if (!resolution?.ok) return Result.fail(resolution?.error || "US company identity resolution failed", {
    code: resolution?.code || "IDENTITY_RESOLUTION_FAILED",
    identityResolution: resolution,
    contentRetained: true
  });
  if (resolution.allowCreate) return Result.ok({ identityResolution: resolution });
  return Result.fail(resolution.decision?.reason || "US company identity requires review", {
    code: resolution.requiresManualReview
      ? "IDENTITY_MANUAL_REVIEW_REQUIRED"
      : "IDENTITY_EXISTING_ENTITY",
    identityResolution: resolution,
    matchedIdentityId: resolution.matchedIdentityId || "",
    contentRetained: true
  });
}

function buildIdentityCompanyProjection(company = {}) {
  return {
    id: company.id,
    title: company.title,
    nameEn: company.nameEn,
    nameZh: company.nameZh,
    companyName: company.companyName,
    aliases: company.aliases,
    companyAliases: company.companyAliases,
    website: company.website,
    officialWebsite: company.officialWebsite,
    registrationNumber: company.registrationNumber,
    lei: company.lei,
    status: company.status,
    country: company.country,
    headquartersCountry: company.headquartersCountry
  };
}

function buildNativeCompanyId(candidate = {}, meta = {}) {
  return String(meta.companyId || candidate.usCompanyId || candidate.publishedUsCompanyId || candidate.id || "").trim();
}

function buildCompanyRecord(candidate = {}, { companyId, now, sources = [], versions = [], companyProfileV2Options } = {}) {
  return buildUsCompanyRecord(candidate, { companyId, now, sources, versions, companyProfileV2Options });
}

function buildCandidateSources(candidate = {}, companyId = "", now = new Date().toISOString()) {
  const sources = [];
  const seen = new Set();
  const allowedUrls = buildCandidateSourceAllowlist(candidate);
  function addSource(source = {}) {
    const url = String(source.url || source.sourceUrl || source.path || "").trim();
    const title = String(source.title || source.sourceTitle || url || "US radar source").trim();
    const text = source.text || source.excerpt || source.rawText || "";
    if (!isAllowedCandidateSource(source, allowedUrls)) return;
    if (!shouldKeepPublishedSource({ ...source, url, title, text })) return;
    const key = (url || title).toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    const classification = classifyUsCompanySource({
      url,
      title,
      searchSummary: source.summary || "",
      searchSnippet: source.excerpt || "",
      rawText: text
    });
    const normalizedSource = {
      ...source,
      url,
      title,
      sourceType: source.sourceType || source.type || classification.sourceType || "US雷达来源",
      sourceStrength: source.sourceStrength || classification.sourceStrength || "weak",
      sourceAcquisitionStatus: source.sourceAcquisitionStatus || "accepted"
    };
    sources.push({
      id: `${companyId}:source_${sources.length + 1}`,
      title,
      url,
      sourceType: normalizedSource.sourceType,
      sourceStrength: normalizedSource.sourceStrength,
      sourceAcquisitionStatus: normalizedSource.sourceAcquisitionStatus,
      text,
      data: normalizedSource,
      createdAt: source.extractedAt || source.createdAt || now
    });
  }
  if (candidate.sourceUrl || !collectSourceCorrectionExcludedUrls(candidate).size) {
    addSource({
      title: candidate.sourceTitle,
      url: candidate.sourceUrl,
      sourceType: candidate.sourceType || "funding_news",
      sourceStrength: candidate.sourceStrength,
      sourceAcquisitionStatus: candidate.sourceAcquisitionStatus,
      publishedAt: candidate.sourcePublishedAt || "",
      text: candidate.sourceExcerpt || candidate.sourceSummary || ""
    });
  }
  for (const material of Array.isArray(candidate.sourceMaterials) ? candidate.sourceMaterials : []) addSource(material);
  for (const excerpt of Array.isArray(candidate.sourceExcerpts) ? candidate.sourceExcerpts : []) addSource(excerpt);
  for (const evidence of Array.isArray(candidate.sourceEvidence) ? candidate.sourceEvidence : []) {
    addSource({
      title: evidence.sourceTitle,
      url: evidence.sourceUrl,
      sourceType: evidence.sourceType,
      sourceStrength: evidence.sourceStrength,
      sourceAcquisitionStatus: evidence.sourceAcquisitionStatus,
      text: evidence.excerpt || evidence.value
    });
  }
  for (const url of Array.isArray(candidate.sourceUrls) ? candidate.sourceUrls : []) addSource({ url, title: url, sourceType: "search_result" });
  return sources;
}

function sanitizeCandidateSourcesForPublish(candidate = {}) {
  const sourceSafeCandidate = applySourceCorrectionExclusions(candidate).company;
  const allowedUrls = buildCandidateSourceAllowlist(sourceSafeCandidate);
  return {
    ...sourceSafeCandidate,
    sourceMaterials: filterPublishableCandidateSourceList(sourceSafeCandidate.sourceMaterials, allowedUrls),
    sourceExcerpts: filterPublishableCandidateSourceList(sourceSafeCandidate.sourceExcerpts, allowedUrls),
    sourceEvidence: filterPublishableCandidateSourceList(sourceSafeCandidate.sourceEvidence, allowedUrls, { keepWithoutUrl: true })
  };
}

function filterPublishableCandidateSourceList(items = [], allowedUrls = new Set(), options = {}) {
  return (Array.isArray(items) ? items : []).filter((item) => {
    const url = item?.url || item?.sourceUrl || item?.path || "";
    if (!url && options.keepWithoutUrl) return true;
    return isAllowedCandidateSource(item, allowedUrls) && shouldKeepPublishedSource(item);
  });
}

function shouldKeepPublishedSource(source = {}) {
  if (source.sourceRelevant === false) return false;
  const explicitType = source.sourceType || source.type || "";
  if (explicitType === "blocked" || explicitType === "database_reference" || explicitType === "search_noise" || explicitType === "api_required") return false;
  const classification = classifyUsCompanySource({
    url: source.url || source.sourceUrl || "",
    title: source.title || source.sourceTitle || "",
    searchSummary: source.summary || "",
    searchSnippet: source.excerpt || "",
    rawText: source.text || source.rawText || ""
  });
  if (classification.blocked) return false;
  const sourceType = source.sourceType || source.type || classification.sourceType || "";
  if (sourceType === "database_reference" || sourceType === "search_noise" || sourceType === "api_required") return false;
  if (sourceType === "search_result" && !String(source.text || source.excerpt || source.rawText || "").trim()) return false;
  return true;
}

function buildCandidateSourceAllowlist(candidate = {}) {
  const urls = [];
  const addUrl = (value) => {
    const url = String(value || "").trim();
    if (url) urls.push(url);
  };
  addUrl(candidate.sourceUrl);
  for (const material of Array.isArray(candidate.sourceMaterials) ? candidate.sourceMaterials : []) addUrl(material.url || material.sourceUrl || material.path);
  for (const evidence of Array.isArray(candidate.sourceEvidence) ? candidate.sourceEvidence : []) addUrl(evidence.sourceUrl || evidence.url);
  for (const url of Array.isArray(candidate.sourceUrls) ? candidate.sourceUrls : []) addUrl(url);
  return new Set(urls.map(normalizeSourceUrlForCompare).filter(Boolean));
}

function isAllowedCandidateSource(source = {}, allowedUrls = new Set()) {
  if (!allowedUrls.size) return true;
  const url = normalizeSourceUrlForCompare(source.url || source.sourceUrl || source.path || "");
  if (!url) return true;
  return allowedUrls.has(url);
}

function normalizeSourceUrlForCompare(value = "") {
  return sourceUrlComparisonKey(value, SOURCE_COMPARISON_OPTIONS);
}

module.exports = {
  buildIdentityCompanyProjection,
  createUsCompanyIngestService,
  resolveUsCompanyIdentityBeforeCreate
};
