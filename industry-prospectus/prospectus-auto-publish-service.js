"use strict";

const { Result } = require("../shared/result.js");
const { nowIso } = require("../shared/document-analysis-utils.js");

function createProspectusAutoPublishService({ publishPort, prospectusStore, audit, now } = {}) {
  async function publishProspectusDraft(context = {}) {
    const { prospectus, draft, quality, reviewDisposition } = context;
    if (reviewDisposition?.approvalBlocked) {
      await recordBlocked(context);
      return completeDraft(context);
    }

    reportProgress(context, {
      status: "running",
      message: "质量决策允许发布，正在自动发布招股书解读。",
      detail: `${draft.title}；草稿 ${draft.id}`,
      activity: "auto_publish"
    });
    const published = await callPublishPort({ prospectus, draft, reviewDisposition });
    if (!published.ok) {
      await recordFailure(context, published.error);
      return failRetainedDraft(context, published.error);
    }

    await markPublished(prospectus, published.entryId);
    await audit.record("industry.prospectus.auto_published", {
      jobId: context.jobContext?.jobId || "",
      prospectusId: prospectus.id,
      draftId: draft.id,
      entryId: published.entryId,
      companyName: prospectus.companyName,
      reviewStatus: reviewDisposition?.status || "ready",
      publishedAt: nowIso(now)
    });
    reportProgress(context, {
      status: "success",
      message: "招股书解读已按质量决策自动发布。",
      detail: `${draft.title}；文章 ${published.entryId}`,
      activity: "published",
      entryId: published.entryId
    });
    return {
      ...context,
      shouldStop: true,
      finalResult: Result.ok({
        prospectusId: prospectus.id,
        status: "published",
        outcome: "published",
        draftId: draft.id,
        entryId: published.entryId,
        draftTitle: draft.title,
        report: draft.companyIntro,
        quality,
        reviewDisposition
      })
    };
  }

  async function callPublishPort(payload) {
    if (typeof publishPort?.publishProspectusAnalysisDraft !== "function") {
      return Result.fail("招股书解读自动发布端口未配置");
    }
    try {
      return await publishPort.publishProspectusAnalysisDraft(payload);
    } catch (error) {
      return Result.fail(error);
    }
  }

  async function recordBlocked(context) {
    const { prospectus, draft, reviewDisposition } = context;
    const detail = {
      jobId: context.jobContext?.jobId || "",
      prospectusId: prospectus.id,
      draftId: draft.id,
      companyName: prospectus.companyName,
      reviewStatus: reviewDisposition?.status || "approval_blocked",
      reasons: reviewDisposition?.blockingReasons || [reviewDisposition?.reason].filter(Boolean),
      reportHash: reviewDisposition?.reportHash || "",
      retainedDraft: true
    };
    await audit.record("industry.prospectus.auto_publish_blocked", detail);
    await audit.record("industry.prospectus.generation.blocked", detail);
    reportProgress(context, {
      status: "warning",
      message: "招股书解读已保留为发布阻断草稿。",
      detail: `${draft.title}；${reviewDisposition?.reason || "存在高风险阻断项"}`,
      activity: "blocked"
    });
  }

  async function recordFailure(context, error) {
    const { prospectus, draft, reviewDisposition } = context;
    const autoPublish = { status: "failed", error: String(error || "自动发布失败"), failedAt: nowIso(now) };
    Object.assign(prospectus, {
      status: "draft",
      updatedAt: nowIso(now),
      data: { ...(prospectus.data || {}), autoPublish }
    });
    await prospectusStore.upsertProspectus(prospectus);
    await audit.record("industry.prospectus.auto_publish_failed", {
      jobId: context.jobContext?.jobId || "",
      prospectusId: prospectus.id,
      draftId: draft.id,
      companyName: prospectus.companyName,
      reviewStatus: reviewDisposition?.status || "ready",
      error: autoPublish.error
    });
    reportProgress(context, {
      status: "warning",
      message: "招股书解读草稿已保留，但自动发布失败。",
      detail: autoPublish.error,
      activity: "publish_failed"
    });
  }

  async function markPublished(prospectus, entryId) {
    Object.assign(prospectus, {
      finalEntryId: entryId,
      status: "published",
      failureReason: "",
      updatedAt: nowIso(now),
      data: {
        ...(prospectus.data || {}),
        publishedEntryId: entryId,
        autoPublish: { status: "published", entryId, publishedAt: nowIso(now) }
      }
    });
    await prospectusStore.upsertProspectus(prospectus);
  }

  function completeDraft(context, patch = {}) {
    const { prospectus, draft, quality, reviewDisposition } = context;
    return {
      ...context,
      shouldStop: true,
      finalResult: Result.ok({
        prospectusId: prospectus.id,
        status: "draft",
        outcome: "draft_blocked",
        draftId: draft.id,
        draftTitle: draft.title,
        report: draft.companyIntro,
        quality,
        reviewDisposition,
        ...patch
      })
    };
  }

  function failRetainedDraft(context, error) {
    const { prospectus, draft, quality, reviewDisposition } = context;
    const message = String(error || "招股书解读自动发布失败");
    return {
      ...context,
      shouldStop: true,
      finalResult: Result.fail(message, {
        prospectusId: prospectus.id,
        status: "draft",
        outcome: "publish_failed",
        draftId: draft.id,
        draftTitle: draft.title,
        report: draft.companyIntro,
        quality,
        reviewDisposition,
        autoPublishError: message,
        retainedContent: true,
        retryable: true,
        retryAction: "prospectus-analysis"
      })
    };
  }

  function reportProgress(context, values) {
    context.jobContext?.reportProgress?.({
      stage: "prospectus-publish",
      stageIndex: 6,
      status: values.status,
      message: values.message,
      detail: values.detail,
      monitor: {
        kind: "prospectus",
        activity: values.activity,
        draftId: context.draft?.id || "",
        entryId: values.entryId || "",
        reviewStatus: context.reviewDisposition?.status || "ready",
        approvalBlocked: Boolean(context.reviewDisposition?.approvalBlocked)
      }
    });
  }

  return { publishProspectusDraft };
}

module.exports = { createProspectusAutoPublishService };
