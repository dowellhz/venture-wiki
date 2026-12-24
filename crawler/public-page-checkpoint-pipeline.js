"use strict";

const { buildPipelineInputRevision } = require("../shared/pipeline-stage-checkpoint-service.js");
const { fallbackQuality, isAcceptedPage, isNoisyPublicText } = require("./public-page-result-utils.js");

function createPublicPageCheckpointPipeline({ pageContentQualityService, pageContentAiAuditService }) {
  async function acquireAndReview(url, mode, context, acquire) {
    const prepare = async () => {
      const page = await acquire();
      const deterministic = pageContentQualityService?.assess
        ? pageContentQualityService.assess({ ...page, noisy: isNoisyPublicText(page.text || page.rawMarkdown) })
        : fallbackQuality(page);
      // HTML has already contributed to deterministic checks. The AI audit
      // consumes extracted text; do not duplicate large HTML in the ledger.
      const { rawHtml: _rawHtml, ...content } = page;
      return { page: context.searchCheckpoint?.run ? content : page, deterministic };
    };
    const input = { operation: "public-page-acquisition-v1", url, mode, refresh: context.refresh === true };
    const acquired = context.searchCheckpoint?.run
      ? await context.searchCheckpoint.run(input, prepare, {
        shouldPersist: value => !value.page.error && Boolean(String(value.page.text || value.page.rawMarkdown || "").trim())
      }) : await prepare();
    const review = async () => {
      const { page, deterministic } = acquired;
      if (deterministic.verdict === "bad" && !isAcceptedPage({ ...page, quality: deterministic })) {
        return { ...page, quality: deterministic, aiAudit: { available: false, valid: null, reason: "确定性质量门已阻断" } };
      }
      const aiAudit = await pageContentAiAuditService?.auditPage?.(page, context)
        || { available: false, valid: null, reason: "AI 审计未配置" };
      const quality = pageContentQualityService?.applyAiAudit
        ? pageContentQualityService.applyAiAudit(deterministic, aiAudit) : deterministic;
      return { ...page, quality, aiAudit };
    };
    return context.searchCheckpoint?.run
      ? context.searchCheckpoint.run({ operation: "public-page-review-v1", url, mode,
        contentRevision: buildPipelineInputRevision(acquired) }, review, {
        shouldPersist: value => isAcceptedPage(value) && value.aiAudit?.available === true
      }) : review();
  }
  return { acquireAndReview };
}

module.exports = { createPublicPageCheckpointPipeline };
