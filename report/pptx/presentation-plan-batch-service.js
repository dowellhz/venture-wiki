"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../../shared/result.js");

const DEFAULT_PRESENTATION_BATCH_SIZE = 4;
const MAXIMUM_PRESENTATION_BATCH_SIZE = 8;

function buildPresentationPlanBatches(plan = {}, options = {}) {
  if (!Array.isArray(plan.slides) || !plan.slides.length) {
    return Result.fail("PPT 批量规划需要至少一页");
  }
  const batchSize = normalizeBatchSize(options.batchSize);
  const slideIds = plan.slides.map((slide) => String(slide?.slideId || ""));
  if (slideIds.some((slideId) => !/^slide-[0-9a-f]{16}$/.test(slideId))) {
    return Result.fail("PPT 批量规划需要稳定 slideId");
  }
  if (new Set(slideIds).size !== slideIds.length) {
    return Result.fail("PPT 批量规划不能包含重复 slideId");
  }
  const styleFingerprint = String(plan.styleManifest?.fingerprint || "");
  const batches = [];
  for (let offset = 0; offset < plan.slides.length; offset += batchSize) {
    const batchSlides = plan.slides.slice(offset, offset + batchSize);
    const ids = batchSlides.map((slide) => slide.slideId);
    batches.push({
      batchId: buildBatchId(plan.entryRevision, styleFingerprint, ids),
      batchIndex: batches.length + 1,
      startSlideIndex: offset + 1,
      endSlideIndex: offset + batchSlides.length,
      slideIds: ids,
      styleFingerprint
    });
  }
  const batchCount = batches.length;
  return Result.ok({
    batches: batches.map((batch) => ({ ...batch, batchCount })),
    batchSize
  });
}

function validatePresentationPlanBatches(plan = {}) {
  if (!Array.isArray(plan.planningBatches) || !plan.planningBatches.length) {
    return Result.fail("PPT execution batches 缺失");
  }
  const expectedSlideIds = (plan.slides || []).map((slide) => slide.slideId);
  const actualSlideIds = plan.planningBatches.flatMap((batch) => batch.slideIds || []);
  if (JSON.stringify(actualSlideIds) !== JSON.stringify(expectedSlideIds)) {
    return Result.fail("PPT execution batches 未按顺序覆盖全部页面");
  }
  const batchIds = plan.planningBatches.map((batch) => batch.batchId);
  if (new Set(batchIds).size !== batchIds.length) {
    return Result.fail("PPT execution batchId 重复");
  }
  for (const [index, batch] of plan.planningBatches.entries()) {
    if (batch.batchIndex !== index + 1 || batch.batchCount !== plan.planningBatches.length) {
      return Result.fail("PPT execution batch 序号无效");
    }
    if ((batch.slideIds || []).length > MAXIMUM_PRESENTATION_BATCH_SIZE) {
      return Result.fail("PPT execution batch 超过容量上限");
    }
    if (String(batch.styleFingerprint || "") !== String(plan.styleManifest?.fingerprint || "")) {
      return Result.fail("PPT execution batch 的 style manifest 不一致");
    }
  }
  return Result.ok({ batches: plan.planningBatches });
}

function buildBatchId(entryRevision, styleFingerprint, slideIds) {
  const identity = [entryRevision || "unversioned", styleFingerprint, ...slideIds].join("\u0000");
  return `batch-${createHash("sha256").update(identity).digest("hex").slice(0, 16)}`;
}

function normalizeBatchSize(value) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) return DEFAULT_PRESENTATION_BATCH_SIZE;
  return Math.min(MAXIMUM_PRESENTATION_BATCH_SIZE, number);
}

module.exports = {
  DEFAULT_PRESENTATION_BATCH_SIZE,
  MAXIMUM_PRESENTATION_BATCH_SIZE,
  buildPresentationPlanBatches,
  validatePresentationPlanBatches
};
