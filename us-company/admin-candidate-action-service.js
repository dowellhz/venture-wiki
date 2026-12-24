const { Result } = require("../shared/result.js");
const { isStaleLowConfidenceCandidate } = require("./candidate-workflow-service.js");
const { normalizeConfig } = require("./radar-config-service.js");
const { CANDIDATE_COMMAND } = require("./candidate-aggregate.js");
const { createUsCompanyCandidateCommandService } = require("./candidate-command-service.js");
const { createUsCompanyCandidateSnapshotRepository } = require("./candidate-snapshot-repository.js");

function createUsCompanyAdminCandidateActionService({
  readRadarState,
  writeRadarState,
  getStatus,
  audit,
  postgresWikiStore,
  canPublishNatively,
  publishCandidateNatively,
  isCandidatePublishedToUsCompany,
  candidateCommandService = createUsCompanyCandidateCommandService({
    repository: createUsCompanyCandidateSnapshotRepository({ readRadarState, writeRadarState })
  })
}) {
  async function archiveCandidate(payload = {}) {
    const candidateId = String(payload.candidateId || "").trim();
    const changed = await candidateCommandService.execute(candidateId, {
      type: CANDIDATE_COMMAND.ARCHIVE_LOW_CONFIDENCE,
      actor: payload.actor || "US radar",
      reason: payload.reason || "低置信候选归档"
    });
    if (!changed.ok) return changed;
    await audit.record("us_company.radar.archive", {
      actor: payload.actor || "US radar",
      candidateId
    });
    return { ...(await getStatus()), action: "archive-candidate", message: "候选已归档。" };
  }

  async function archiveStaleLowConfidence(payload = {}) {
    const radar = await readRadarState();
    const config = normalizeConfig(radar.config || {});
    const retentionDays = Math.max(0, Number(payload.retentionDays ?? config.lowConfidenceRetentionDays ?? 0));
    const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
    let archived = 0;
    const staleCandidates = (radar.candidates || []).filter((candidate) => isStaleLowConfidenceCandidate(candidate, cutoffMs));
    for (const candidate of staleCandidates) {
      const changed = await candidateCommandService.execute(candidate.id, {
        type: CANDIDATE_COMMAND.ARCHIVE_LOW_CONFIDENCE,
        actor: payload.actor || "US radar",
        reason: `低置信候选超过 ${retentionDays} 天`
      });
      if (changed.ok) archived += 1;
    }
    if (!archived) return { ...(await getStatus()), action: "archive-stale-low-confidence", message: "没有需要归档的低置信候选。" };
    await audit.record("us_company.radar.archive_stale_low_confidence", {
      actor: payload.actor || "US radar",
      retentionDays,
      archived
    });
    return { ...(await getStatus()), action: "archive-stale-low-confidence", message: `已归档 ${archived} 条低置信候选。` };
  }

  async function reviewChinaCompanyArchive(payload = {}, reviewStatus) {
    const candidateId = String(payload.candidateId || "").trim();
    const radar = await readRadarState();
    const candidates = Array.isArray(radar.candidates) ? radar.candidates : [];
    const target = candidates.find((candidate) => candidate.id === candidateId);
    if (!target) return Result.fail("未找到候选");
    if (target.status !== "archived_china_company") return Result.fail("该候选不是中国公司自动归档记录");
    const restored = reviewStatus === "false_positive";
    const changed = await candidateCommandService.execute(candidateId, {
      type: restored ? CANDIDATE_COMMAND.RESTORE_CHINA_ARCHIVE : CANDIDATE_COMMAND.CONFIRM_CHINA_ARCHIVE,
      actor: payload.actor || "当前用户"
    });
    if (!changed.ok) return changed;
    await audit.record(`us_company.radar.china_company_${restored ? "restored" : "confirmed"}`, {
      actor: payload.actor || "当前用户",
      candidateId,
      companyName: target.nameEn || target.companyName || "",
      previousConfidence: target.chinaCompanyConfidence || target.aiNormalization?.chinaCompanyConfidence || 0,
      evidenceUrls: target.chinaCompanyEvidenceUrls || target.aiNormalization?.chinaCompanyEvidenceUrls || []
    });
    return {
      ...(await getStatus()),
      action: restored ? "restore-china-company" : "confirm-china-company",
      message: restored ? "已恢复为待审核候选，并记录为中国公司分类误判。" : "已确认中国公司归档判断。"
    };
  }

  const restoreChinaCompany = (payload) => reviewChinaCompanyArchive(payload, "false_positive");
  const confirmChinaCompany = (payload) => reviewChinaCompanyArchive(payload, "confirmed");

  async function resetEntityIdentity(payload = {}) {
    const candidateId = String(payload.candidateId || "").trim();
    const changed = await candidateCommandService.execute(candidateId, {
      type: CANDIDATE_COMMAND.RESET_ENTITY_IDENTITY,
      actor: payload.actor || "当前用户"
    });
    if (!changed.ok) return changed;
    await audit.record("us_company.radar.entity_identity_reset", {
      actor: payload.actor || "当前用户",
      candidateId,
      previousConflict: changed.candidate?.resolvedEntityIdentityConflicts?.at(-1) || null
    });
    return {
      ...(await getStatus()),
      action: "reset-entity-identity",
      message: "已清除冲突关联并保留核验记录，候选将从现有材料继续自动重评。"
    };
  }

  async function confirmLinkExisting(payload = {}) {
    const candidateId = String(payload.candidateId || "").trim();
    const radar = await readRadarState();
    const candidates = Array.isArray(radar.candidates) ? radar.candidates : [];
    const target = candidates.find((candidate) => candidate.id === candidateId);
    if (!target) return Result.fail("未找到候选");
    const best = Array.isArray(target.matchCandidates) ? target.matchCandidates[0] : null;
    const linkedEntryId = target.linkedEntryId || best?.entryId || "";
    const linkedEntryTitle = target.linkedEntryTitle || best?.entryTitle || "";
    if (!linkedEntryId) return Result.fail("该候选没有可链接的已有公司");
    const changed = await candidateCommandService.execute(candidateId, {
      type: CANDIDATE_COMMAND.LINK_EXISTING,
      actor: payload.actor || "US radar",
      entryId: linkedEntryId,
      entryTitle: linkedEntryTitle,
      score: best?.score,
      matchBasis: best?.matchBasis,
      matchedSourceUrls: best?.matchedSourceUrls
    });
    if (!changed.ok) return changed;
    await audit.record("us_company.radar.link_existing", {
      actor: payload.actor || "US radar",
      candidateId,
      linkedEntryId,
      linkedEntryTitle
    });
    return { ...(await getStatus()), action: "confirm-link-existing", message: `已标记为链接已有公司：${linkedEntryTitle || linkedEntryId}。` };
  }

  async function createIngestJob(payload = {}) {
    payload.signal?.throwIfAborted();
    const candidateId = String(payload.candidateId || "").trim();
    const radar = await readRadarState();
    const candidates = Array.isArray(radar.candidates) ? radar.candidates : [];
    const target = candidates.find((candidate) => candidate.id === candidateId);
    if (!target) return Result.fail("未找到候选");
    if (target.status === "linked_existing" || target.linkedEntryId) return Result.fail("该候选已匹配已有公司，请走链接更新流程");
    const now = new Date().toISOString();
    if (!canPublishNatively()) return Result.fail("US 公司专用入库不可用");
    const started = await candidateCommandService.execute(candidateId, {
      type: CANDIDATE_COMMAND.START_PUBLISH,
      actor: payload.actor || "US radar"
    });
    if (!started.ok) return started;
    let native = null;
    try {
      native = await publishCandidateNatively(target, { actor: payload.actor || "US radar", updatedAt: now,
        manualRetry: true, signal: payload.signal, taskId: payload.taskId });
    } catch (error) {
      const message = error?.message || String(error);
      await candidateCommandService.execute(candidateId, {
        type: CANDIDATE_COMMAND.FAIL_PUBLISH,
        actor: payload.actor || "US radar",
        error: message
      });
      await audit.record("us_company.radar.native_publish_failed", {
        actor: payload.actor || "US radar",
        candidateId,
        companyName: target.nameEn || target.companyName || "",
        reason: message
      });
      return { ...(await getStatus()), ok: false, action: "create-ingest-job", error: message, message: `复杂详情生成失败，未生成 US 公司：${message}` };
    }
    const published = await candidateCommandService.execute(candidateId, {
      type: CANDIDATE_COMMAND.PUBLISH,
      actor: payload.actor || "US radar",
      companyId: native.companyId,
      companyTitle: target.nameEn || target.companyName || ""
    });
    if (!published.ok) return published;
    await audit.record("us_company.radar.native_publish", {
      actor: payload.actor || "US radar",
      candidateId,
      companyId: native.companyId,
      companyName: target.nameEn || target.companyName || ""
    });
    return { ...(await getStatus()), action: "create-ingest-job", message: `已生成 US 公司：${target.nameEn || target.companyName || ""}。`, companyId: native.companyId };
  }

  async function deleteCompany(payload = {}) {
    const companyId = String(payload.companyId || payload.id || "").trim();
    if (!companyId) return Result.fail("US 公司 id 不能为空");
    if (!postgresWikiStore?.deleteUsCompanyRecord) return Result.fail("US 公司专用删除不可用");
    const existing = typeof postgresWikiStore.readUsCompanyById === "function"
      ? await postgresWikiStore.readUsCompanyById(companyId).catch(() => null)
      : null;
    const deleted = await postgresWikiStore.deleteUsCompanyRecord(companyId);
    if (!deleted?.ok) return deleted || { ok: false, error: "删除失败" };
    const now = new Date().toISOString();
    const radar = await readRadarState();
    const candidates = Array.isArray(radar.candidates) ? radar.candidates : [];
    const nextCandidates = candidates.filter((candidate) => !isCandidatePublishedToUsCompany(candidate, companyId));
    const candidateDeleted = nextCandidates.length !== candidates.length;
    if (candidateDeleted) await writeRadarState({ ...radar, candidates: nextCandidates, updatedAt: now,
      deletedCandidateIds: candidates.filter((candidate) => isCandidatePublishedToUsCompany(candidate, companyId)).map((candidate) => candidate.id) });
    await audit.record("us_company.delete", {
      actor: payload.actor || "当前用户",
      companyId,
      companyName: existing?.title || existing?.nameEn || existing?.companyName || "",
      candidateDeleted
    });
    return { ...(await getStatus()), action: "delete-company", message: `已删除 US 公司：${existing?.title || companyId}。`, companyId };
  }

  return {
    archiveCandidate,
    archiveStaleLowConfidence,
    confirmChinaCompany,
    confirmLinkExisting,
    createIngestJob,
    deleteCompany,
    resetEntityIdentity,
    restoreChinaCompany
  };
}

module.exports = { createUsCompanyAdminCandidateActionService };
