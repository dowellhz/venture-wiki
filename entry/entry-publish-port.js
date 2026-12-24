"use strict";

const { Result } = require("../shared/result.js");

function createEntryPublishPort({ approveDraft = null } = {}) {
  return {
    async publishPaperAnalysisDraft({ paper, draft } = {}) {
      if (typeof approveDraft !== "function") {
        return Result.ok({ draftId: draft.id, status: "draft" });
      }
      const result = await approveDraft({
        draftId: draft.id,
        reviewer: paper.data?.submitter || "论文解读自动发布",
        autoApproved: true,
        bypassQualityGate: true,
        qualityProfile: "paper_analysis"
      });
      if (!result?.ok) return Result.fail(result?.error || "论文解读自动发布失败");
      return Result.ok({
        draftId: draft.id,
        entryId: result.entryId || "",
        status: "published"
      });
    },

    async publishProspectusAnalysisDraft({ prospectus, draft, reviewDisposition } = {}) {
      if (reviewDisposition?.approvalBlocked) {
        return Result.ok({
          draftId: draft.id,
          status: "draft",
          reviewDisposition
        });
      }
      if (typeof approveDraft !== "function") {
        return Result.fail("招股书解读自动发布服务未配置", { draftId: draft.id, status: "draft" });
      }
      const result = await approveDraft({
        draftId: draft.id,
        reviewer: prospectus.data?.submitter || "招股书解读自动发布",
        autoApproved: true,
        bypassQualityGate: false,
        qualityProfile: "prospectus_publish"
      });
      if (!result?.ok) {
        return Result.fail(result?.error || "招股书解读自动发布失败", {
          draftId: draft.id,
          status: "draft",
          reviewDisposition: result?.reviewDisposition || reviewDisposition
        });
      }
      if (!result.entryId) {
        return Result.fail("招股书解读自动发布未返回文章 ID", { draftId: draft.id, status: "draft" });
      }
      return Result.ok({
        draftId: draft.id,
        entryId: result.entryId,
        status: "published"
      });
    },

    async publishIndustryResearchDraft({ draftId, reviewer } = {}) {
      if (typeof approveDraft !== "function") {
        return Result.fail("行业研究草稿自动发布服务未配置", { draftId, status: "draft" });
      }
      return approveDraft({
        draftId,
        reviewer: reviewer || "行业研究草稿自动复审",
        autoApproved: true,
        bypassQualityGate: false,
        qualityProfile: "industry_publish",
        versionReason: "行业研究草稿重新审计后自动发布",
        versionSource: "industry_research_draft_reaudit"
      });
    }
  };
}

module.exports = {
  createEntryPublishPort
};
