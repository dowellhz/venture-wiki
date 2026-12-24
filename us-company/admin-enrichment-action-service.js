const { createCandidateMatchIndex } = require("./candidate-match-index.js");
const { mergeCandidateSnapshot } = require("./candidate-snapshot-merge-service.js");
const { Result } = require("../shared/result.js");
const {
  applyExactSourceExistingCompanyMatch, collectSourceUrls
} = require("./existing-company-match-service.js");
const { normalizeCompanyName } = require("./candidate-utils.js");
const { normalizeUsCompanyLookupName } = require("./name-utils.js");
const { DEFAULT_CONFIG, normalizeConfig } = require("./radar-config-service.js");
const { canAutoPublishCandidate, isCandidateEntityAutomationBlocked, shouldEnrichCandidate } = require("./candidate-workflow-service.js");
const { US_COMPANY_SEARCH_STRATEGY_VERSION } = require("./search-query-builder.js");
const {
  startCandidateEnrichment
} = require("./candidate-enrichment-lifecycle.js");
const {
  createUsCompanyOwnedEnrichmentRunner,
  failUsCompanyEnrichment,
  isPersistenceBoundaryError
} = require("./enrichment-owned-execution-service.js");

function createUsCompanyAdminEnrichmentActionService({
  readRadarState,
  writeRadarState,
  getStatus,
  audit,
  enrichmentService,
  prepareEnrichmentExecution = null,
  getSearchRuntimeRevision = () => "unconfigured",
  readEntriesForMatching,
  applyAutomation,
  log = () => {}
}) {
  const runOwnedEnrichment = createUsCompanyOwnedEnrichmentRunner({
    enrichmentService,
    prepareEnrichmentExecution,
    getSearchRuntimeRevision
  }).run;
  async function addManualCompany(payload = {}) {
    const companyName = normalizeCompanyName(payload.companyName || payload.name || "");
    if (!companyName) return Result.fail("请输入公司名称");
    const radar = await readRadarState({ candidatesOnly: true });
    const config = normalizeConfig(radar.config || {});
    const entries = await readEntriesForMatching();
    const candidates = Array.isArray(radar.candidates) ? radar.candidates : [];
    const now = new Date().toISOString();
    const existing = candidates.find((candidate) => {
      const existingName = normalizeUsCompanyLookupName(candidate.nameEn || candidate.companyName || "");
      return existingName && existingName === normalizeUsCompanyLookupName(companyName);
    });
    if (existing?.publishedEntryId || existing?.publishedUsCompanyId || existing?.status === "published_new") {
      return { ...(await getStatus()), action: "add-company", message: `${companyName} 已经生成，无需重复添加。` };
    }
    const manualCandidate = startCandidateEnrichment(buildManualCandidate(existing, companyName, now), {
      now,
      runId: id("us_company_enrichment")
    });
    const baseCandidates = existing
      ? candidates.map((candidate) => candidate.id === existing.id ? manualCandidate : candidate)
      : [manualCandidate, ...candidates].slice(0, Number(config.maxCandidates || DEFAULT_CONFIG.maxCandidates));
    let enriched = manualCandidate;
    await writeRadarState({ ...radar, config, candidates: baseCandidates, updatedAt: now });
    enriched = await runOwnedEnrichment(manualCandidate, entries, config);
    const reconciledCandidates = reconcileEnrichedCandidateList(
      baseCandidates.map((candidate) => candidate.id === manualCandidate.id ? enriched : candidate),
      config
    );
    const automation = await applyAutomation(reconciledCandidates, config, payload.actor || "US radar", payload);
    await writeRadarState({ ...radar, config, candidates: automation.candidates, updatedAt: new Date().toISOString() });
    await audit.record("us_company.radar.manual_add", {
      actor: payload.actor || "US radar",
      companyName,
      candidateId: manualCandidate.id,
      status: enriched.status,
      autoLinked: automation.linked,
      autoPublished: automation.published
    });
    return {
      ...(await getStatus()),
      action: "add-company",
      message: `已添加并处理 ${companyName}：自动链接 ${automation.linked} 条，自动入库 ${automation.published} 条。`
    };
  }

  async function enrichCandidateAction(payload = {}) {
    const candidateId = String(payload.candidateId || "").trim();
    const radar = await readRadarState({ candidatesOnly: true });
    const entries = await readEntriesForMatching();
    const candidates = Array.isArray(radar.candidates) ? radar.candidates : [];
    const target = candidates.find((candidate) => candidate.id === candidateId);
    if (!target) return Result.fail("未找到候选");
    const config = normalizeConfig(radar.config || {});
    const exactMatch = applyExactSourceExistingCompanyMatch(target, entries);
    if (exactMatch.status === "linked_existing") {
      const automation = await applyAutomation(
        candidates.map((candidate) => candidate.id === candidateId ? exactMatch : candidate),
        config,
        payload.actor || "US radar"
      );
      await writeRadarState({ ...radar, candidates: automation.candidates, updatedAt: exactMatch.updatedAt });
      await audit.record("us_company.radar.enrich", {
        actor: payload.actor || "US radar",
        candidateId,
        nameEn: target.nameEn || target.companyName || "",
        status: exactMatch.status,
        matchBasis: exactMatch.matchBasis,
        autoLinked: 1,
        autoPublished: 0
      });
      return { ...(await getStatus()), action: "enrich-candidate", message: `已关联到现有公司 ${exactMatch.linkedEntryTitle || exactMatch.linkedEntryId}，无需重复富化。` };
    }
    const runningTarget = startCandidateEnrichment(target, { runId: id("us_company_enrichment") });
    await writeRadarState({
      ...radar,
      candidates: candidates.map((candidate) => candidate.id === candidateId ? runningTarget : candidate),
      updatedAt: runningTarget.updatedAt
    });
    const enriched = await runOwnedEnrichment(runningTarget, entries, config, payload);
    const reconciledCandidates = reconcileEnrichedCandidateList(
      candidates.map((candidate) => candidate.id === candidateId ? enriched : candidate),
      config
    );
    const automation = await applyAutomation(reconciledCandidates, config, payload.actor || "US radar", payload);
    await writeRadarState({ ...radar, candidates: automation.candidates, updatedAt: new Date().toISOString() });
    await audit.record("us_company.radar.enrich", {
      actor: payload.actor || "US radar",
      candidateId,
      nameEn: target.nameEn || target.companyName || "",
      status: enriched.status,
      confidence: enriched.confidence,
      evidenceCount: enriched.sourceEvidence?.length || 0,
      autoLinked: automation.linked,
      autoPublished: automation.published
    });
    return { ...(await getStatus()), action: "enrich-candidate", message: `已自动处理 ${enriched.nameEn || enriched.companyName || "候选"}，自动链接 ${automation.linked} 条，自动入库 ${automation.published} 条，自动忽略 ${automation.archived || 0} 条。` };
  }

  async function enrichPendingCandidates(payload = {}, snapshot) {
    const batchStartedAt = Date.now();
    const limit = Math.max(1, Math.min(10, Number(payload.limit || 3)));
    const radar = snapshot || await readRadarState({ candidatesOnly: true });
    const entries = await readEntriesForMatching();
    const originalCandidates = Array.isArray(radar.candidates) ? radar.candidates : [];
    const config = normalizeConfig(radar.config || {});
    const mergedCandidates = reconcileEnrichedCandidateList(originalCandidates, config);
    const prelinked = reconcileExactSourceMatches(mergedCandidates, entries);
    const candidates = prelinked.candidates;
    if (prelinked.changed || mergedCandidates.some((candidate) => candidate.mergedIntoCandidateId
      && !originalCandidates.some((old) => old.id === candidate.id && old.mergedIntoCandidateId))) {
      await writeRadarState({ ...radar, candidates, updatedAt: new Date().toISOString() });
    }
    const targets = candidates.filter((candidate) => shouldEnrichCandidate(candidate, config)).filter((candidate) => candidate.enrichmentStatus !== "running").slice(0, limit);
    log(`enrich-pending-start limit=${limit} targets=${targets.map((item) => `${item.nameEn || item.companyName || item.title || item.id}:${item.status || ""}`).join(",") || "none"}`);
    if (!targets.length) return applyAutomationWithoutTargets({ radar, candidates, config, payload });
    let workingCandidates = candidates;
    let totalLinked = prelinked.linked;
    let totalPublished = 0;
    let totalArchived = 0;
    let processed = 0;
    for (const target of targets) {
      payload.signal?.throwIfAborted();
      const runningTarget = startCandidateEnrichment(target, { runId: id("us_company_enrichment") });
      workingCandidates = workingCandidates.map((candidate) => candidate.id === target.id ? runningTarget : candidate);
      await writeRadarState({ ...radar, candidates: workingCandidates, updatedAt: runningTarget.updatedAt });
      const result = await enrichOneTarget({ target: runningTarget, entries, config, context: payload });
      workingCandidates = workingCandidates.map((candidate) => candidate.id === target.id ? result.enriched : candidate);
      workingCandidates = reconcileEnrichedCandidateList(workingCandidates, config);
      await writeRadarState({ ...radar, candidates: workingCandidates, updatedAt: new Date().toISOString() });
      processed += 1;
      if (result.enriched.enrichmentFailureCategory === "model_service") break;
      const targetName = target.nameEn || target.companyName || target.title || target.id;
      log(`automation-start target=${targetName}`);
      const automation = await applyAutomation(workingCandidates, config, payload.actor || "US radar", payload);
      log(`automation-finish target=${targetName} linked=${automation.linked} published=${automation.published} archived=${automation.archived || 0} changed=${automation.changed}`);
      workingCandidates = automation.candidates;
      totalLinked += automation.linked || 0;
      totalPublished += automation.published || 0;
      totalArchived += automation.archived || 0;
      if (automation.changed) await writeRadarState({ ...radar, candidates: workingCandidates, updatedAt: new Date().toISOString() });
    }
    await audit.record("us_company.radar.enrich_pending", {
      actor: payload.actor || "US radar",
      count: processed,
      autoLinked: totalLinked,
      autoPublished: totalPublished,
      autoArchived: totalArchived
    });
    log(`enrich-pending-finish elapsedMs=${Date.now() - batchStartedAt}`);
    return { ...(payload.executeQueued ? { candidateCount: workingCandidates.length } : await getStatus()), action: "enrich-pending", message: `已自动处理 ${processed} 条候选，自动链接 ${totalLinked} 条，自动入库 ${totalPublished} 条，自动忽略 ${totalArchived} 条。` };
  }

  async function enrichCandidateList(candidates = [], config = {}) {
    config = normalizeConfig(config);
    const entries = await readEntriesForMatching();
    candidates = reconcileExactSourceMatches(candidates, entries).candidates;
    const limit = Math.max(1, Math.min(10, Number(config.maxEnrichments || 3)));
    const targetIds = new Set(candidates.filter((candidate) => shouldEnrichCandidate(candidate, config)).slice(0, limit).map((candidate) => candidate.id));
    if (!targetIds.size) return candidates;
    const enriched = [];
    for (const candidate of candidates) {
      if (!targetIds.has(candidate.id)) {
        enriched.push(candidate);
        continue;
      }
      const runningCandidate = startCandidateEnrichment(candidate, { runId: id("us_company_enrichment") });
      const result = await runOwnedEnrichment(runningCandidate, entries, config);
      enriched.push(result);
      if (result.enrichmentFailureCategory === "model_service") targetIds.clear();
    }
    return enriched;
  }

  async function applyAutomationWithoutTargets({ radar, candidates, config, payload }) {
    const automation = await applyAutomation(reconcileEnrichedCandidateList(candidates, config), config, payload.actor || "US radar", payload);
    if (automation.changed) await writeRadarState({ ...radar, candidates: automation.candidates, updatedAt: new Date().toISOString() });
    return {
      ...(payload.executeQueued ? { candidateCount: automation.candidates.length } : await getStatus()),
      action: "enrich-pending",
      message: automation.changed
        ? `没有待处理候选，已自动链接 ${automation.linked} 条，自动入库 ${automation.published} 条，自动忽略 ${automation.archived || 0} 条。`
        : "没有待处理候选。"
    };
  }

  async function enrichOneTarget({ target, entries, config, context = {} }) {
    const targetStartedAt = Date.now();
    const targetName = target.nameEn || target.companyName || target.title || target.id;
    log(`enrich-target-start id=${target.id || ""} name=${targetName}`);
    try {
      const enriched = await runOwnedEnrichment(target, entries, config, context);
      if (enriched.enrichmentStatus === "failed") {
        log(`enrich-target-error id=${target.id || ""} name=${targetName} elapsedMs=${Date.now() - targetStartedAt} error=${enriched.enrichmentError || "US radar enrichment failed"}`);
      }
      log(`enrich-target-finish id=${target.id || ""} name=${targetName} status=${enriched.status || ""} enrichmentStatus=${enriched.enrichmentStatus || ""} confidence=${enriched.confidence || ""} sourceCount=${enriched.enrichmentSummary?.sourceCount || 0} elapsedMs=${Date.now() - targetStartedAt}`);
      return { enriched };
    } catch (error) {
      context.signal?.throwIfAborted();
      if (isPersistenceBoundaryError(error)) throw error;
      log(`enrich-target-error id=${target.id || ""} name=${targetName} elapsedMs=${Date.now() - targetStartedAt} error=${error?.stack || error?.message || String(error)}`);
      return {
        enriched: failEnrichmentCandidate(target, error, config)
      };
    }
  }

  return { addManualCompany, enrichCandidateAction, enrichCandidateList, enrichPendingCandidates };
}

function reconcileEnrichedCandidateList(candidates = [], config = {}) {
  const now = Date.now();
  // The discovery window must not evict due retries before the automation batch
  // applies its own enrichment and publication limits.
  return mergeCandidateSnapshot(candidates, [], config.maxCandidates || DEFAULT_CONFIG.maxCandidates, candidate => {
    if (config.autoPublishEnabled === "1" && candidate.ingestStatus === "failed"
      && canAutoPublishCandidate(candidate, config, now)) return true;
    return config.autoEnrichEnabled === "1" && candidate.enrichmentServiceWait
      && shouldEnrichCandidate(candidate, config, now);
  });
}

function reconcileExactSourceMatches(candidates = [], entries = []) {
  const sourceIndex = createCandidateMatchIndex((entries || []).filter(Boolean), collectSourceUrls);
  let linked = 0;
  let changed = false;
  const nextCandidates = candidates.map((candidate) => {
    if (candidate.status === "published_new" || candidate.status === "linked_existing" || /^archived/i.test(String(candidate.status || ""))) return candidate;
    if (isCandidateEntityAutomationBlocked(candidate)) return candidate;
    const next = applyExactSourceExistingCompanyMatch(candidate, sourceIndex.matchingRows(candidate));
    if (next === candidate) return candidate;
    linked += 1;
    changed = true;
    return next;
  });
  return { candidates: nextCandidates, linked, changed };
}

function failEnrichmentCandidate(candidate = {}, error, config = {}) {
  return failUsCompanyEnrichment(candidate, error, config);
}

function buildManualCandidate(existing = {}, companyName = "", now = new Date().toISOString()) {
  return {
    ...(existing || {}),
    id: existing?.id || id("us_company_radar_candidate"),
    candidateKey: existing?.candidateKey || `manual:${normalizeUsCompanyLookupName(companyName)}`,
    companyName,
    nameEn: companyName,
    status: "discovered",
    sourceType: "manual",
    discoverySource: "manual",
    sourceTitle: `Manual US radar company: ${companyName}`,
    sourceUrl: existing?.sourceUrl || `us-company-radar://manual/${encodeURIComponent(normalizeUsCompanyLookupName(companyName) || companyName)}`,
    sourceSummary: `US radar 手动添加公司：${companyName}`,
    sourcePublishedAt: existing?.sourcePublishedAt || now,
    discoveredAt: existing?.discoveredAt || now,
    firstSeenAt: existing?.firstSeenAt || now,
    updatedAt: now,
    enrichmentStatus: "pending",
    enrichmentError: "",
    searchStrategyVersion: US_COMPANY_SEARCH_STRATEGY_VERSION
  };
}

function id(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

module.exports = { createUsCompanyAdminEnrichmentActionService, reconcileExactSourceMatches };
