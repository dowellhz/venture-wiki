"use strict";

const { Result } = require("../shared/result.js");

function createUsCompanyAdminManualEvidenceActionService({
  readRadarState,
  writeRadarState,
  getStatus,
  audit,
  manualEvidenceUrlService,
  enrichCandidateAction
} = {}) {
  async function submitEvidenceUrls(payload = {}) {
    const candidateId = String(payload.candidateId || "").trim();
    if (!candidateId) return Result.fail("缺少候选 ID。");
    if (typeof manualEvidenceUrlService?.supplementCandidate !== "function") {
      return Result.fail("US 人工证据服务不可用", { code: "dependency_unavailable", retryable: true });
    }
    const radar = await readRadarState();
    const candidates = Array.isArray(radar.candidates) ? radar.candidates : [];
    const target = candidates.find((candidate) => candidate.id === candidateId);
    if (!target) return Result.fail("未找到候选");
    if (target.status === "archived_china_company") return Result.fail("中国公司归档候选不能补充海外来源");

    const supplement = await manualEvidenceUrlService.supplementCandidate(target, {
      urls: payload.urls,
      urlText: payload.urlText || payload.url || ""
    });
    if (!supplement.ok) return supplement;
    await writeRadarState({
      ...radar,
      candidates: candidates.map((candidate) => candidate.id === candidateId ? supplement.candidate : candidate),
      updatedAt: supplement.candidate.updatedAt
    });
    await audit.record("us_company.radar.manual_evidence_urls", {
      actor: payload.actor || "US radar",
      candidateId,
      urls: supplement.urls,
      fetched: supplement.pages.length,
      failed: supplement.attempts.filter((item) => item.status === "failed").length
    });
    if (!supplement.pages.length) {
      return {
        ...(await getStatus()),
        action: "submit-evidence-urls",
        message: "提交的 URL 均未读取到可用正文，失败结果已保留。"
      };
    }
    const result = await enrichCandidateAction(payload);
    if (result?.ok === false) return result;
    return {
      ...result,
      action: "submit-evidence-urls",
      message: `已读取 ${supplement.pages.length} 个补充来源，并重新完成公司相关性与入库门禁判断。`
    };
  }

  return { submitEvidenceUrls };
}

module.exports = {
  createUsCompanyAdminManualEvidenceActionService
};
