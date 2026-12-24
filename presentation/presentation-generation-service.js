"use strict";

const { Result } = require("../shared/result.js");
const {
  PRESENTATION_GENERATION_REQUEST_VERSION,
  normalizePresentationGenerationRequest
} = require("./presentation-generation-request.js");

const DEFAULT_MINIMUM_SLIDES = 2;
const DEFAULT_MAXIMUM_REPAIR_ATTEMPTS = 1;

function createPresentationGenerationService({
  renderer,
  inspect,
  qualityGate,
  describeQualityFailure = defaultQualityFailureDescription,
  nowMs = () => Date.now(),
  minimumSlides = DEFAULT_MINIMUM_SLIDES,
  maximumRepairAttempts = DEFAULT_MAXIMUM_REPAIR_ATTEMPTS
} = {}) {
  const renderCandidate = createPresentationCandidateRenderer({ renderer, inspect, qualityGate, nowMs });

  async function generatePresentation(input = {}, context = {}) {
    const normalized = normalizePresentationGenerationRequest(input, { minimumSlides });
    if (!normalized.ok) return normalized;
    const request = normalized.request;
    if (!renderer?.render || typeof inspect !== "function" || !qualityGate) {
      return Result.fail("PPT 生成模块依赖未配置完整", {
        status: 503,
        plan: request.plan
      });
    }

    const restored = restoreGenerationState(request, context);
    context = {
      ...context,
      externalPrimaryReserved: Boolean(restored?.externalPrimaryReserved)
    };
    let candidate = restored?.candidate || toCandidate(request);
    let qualityRepair = restored?.qualityRepair || null;
    let repairAttempts = restored?.repairAttempts || 0;
    let attempt = repairAttempts + 1;

    try {
      context.reportProgress?.({
        stage: "quality_preflight",
        message: "正在检查 PPT 页面容量、主题与布局。"
      });
      let preflight = await qualityGate.inspectPlan(candidate.plan, { attempt });
      if (!preflight.ok) return retainFailureCheckpoint({
        context,
        request,
        candidate,
        attempt,
        qualityRepair,
        result: dependencyFailure(preflight, candidate, qualityRepair)
      });
      await reportCheckpoint(context, request, "quality_preflight", candidate, preflight.report, attempt);

      if (!preflight.report.ok) {
        const repaired = await attemptRepair({
          request,
          candidate,
          report: preflight.report,
          phase: "preflight",
          repairAttempts,
          maximumRepairAttempts
        });
        if (!repaired) return retainFailureCheckpoint({
          context,
          request,
          candidate,
          attempt,
          qualityRepair,
          result: qualityFailure(preflight.report, candidate, qualityRepair, describeQualityFailure)
        });
        candidate = repaired.candidate;
        qualityRepair = repaired.qualityRepair;
        repairAttempts += 1;
        attempt = repairAttempts + 1;
        context.reportProgress?.({
          stage: "remediating",
          message: "质量门未通过，正在切换确定性安全规划。"
        });
        await reportCheckpoint(context, request, "remediated", candidate, preflight.report, attempt, qualityRepair);
        preflight = await qualityGate.inspectPlan(candidate.plan, { attempt });
        if (!preflight.ok) return retainFailureCheckpoint({
          context,
          request,
          candidate,
          attempt,
          qualityRepair,
          result: dependencyFailure(preflight, candidate, qualityRepair)
        });
        await reportCheckpoint(
          context,
          request,
          "quality_preflight",
          candidate,
          preflight.report,
          attempt,
          qualityRepair
        );
        if (!preflight.report.ok) {
          return retainFailureCheckpoint({
            context,
            request,
            candidate,
            attempt,
            qualityRepair,
            result: qualityFailure(preflight.report, candidate, qualityRepair, describeQualityFailure)
          });
        }
      }

      let rendered = await renderCandidate(candidate, attempt, context, qualityRepair, request);
      if ((!rendered.ok || !rendered.qualityReport?.ok) && repairAttempts < maximumRepairAttempts) {
        const report = rendered.qualityReport || renderFailureReport(rendered.error);
        const repaired = await attemptRepair({
          request,
          candidate,
          report,
          phase: "post_render",
          repairAttempts,
          maximumRepairAttempts
        });
        if (repaired) {
          candidate = repaired.candidate;
          qualityRepair = repaired.qualityRepair;
          repairAttempts += 1;
          attempt = repairAttempts + 1;
          context.reportProgress?.({
            stage: "remediating",
            message: "渲染质量异常，正在使用确定性安全规划重试一次。"
          });
          await reportCheckpoint(context, request, "remediated", candidate, report, attempt, qualityRepair);
          const repairedPreflight = await qualityGate.inspectPlan(candidate.plan, {
            attempt
          });
          if (!repairedPreflight.ok) return retainFailureCheckpoint({
            context,
            request,
            candidate,
            attempt,
            qualityRepair,
            result: dependencyFailure(repairedPreflight, candidate, qualityRepair)
          });
          await reportCheckpoint(
            context,
            request,
            "quality_preflight",
            candidate,
            repairedPreflight.report,
            attempt,
            qualityRepair
          );
          if (!repairedPreflight.report.ok) {
            return retainFailureCheckpoint({
              context,
              request,
              candidate,
              attempt,
              qualityRepair,
              result: qualityFailure(repairedPreflight.report, candidate, qualityRepair, describeQualityFailure)
            });
          }
          rendered = await renderCandidate(candidate, attempt, context, qualityRepair, request);
        }
      }

      if (!rendered.ok) {
        return retainFailureCheckpoint({
          context,
          request,
          candidate,
          attempt,
          qualityRepair,
          result: Result.fail(rendered.error, {
            status: 500,
            plan: candidate.plan,
            qualityRepair
          })
        });
      }
      if (!rendered.qualityReport.ok) {
        return retainFailureCheckpoint({
          context,
          request,
          candidate,
          attempt,
          qualityRepair,
          result: qualityFailure(rendered.qualityReport, candidate, qualityRepair, describeQualityFailure)
        });
      }
      await reportCheckpoint(
        context,
        request,
        "completed",
        candidate,
        rendered.qualityReport,
        attempt,
        qualityRepair,
        rendered
      );
      return Result.ok({
        ...rendered,
        plan: candidate.plan,
        planningMode: candidate.planningMode,
        presentationWarnings: candidate.presentationWarnings,
        qualityRepair
      });
    } catch (error) {
      return retainFailureCheckpoint({
        context,
        request,
        candidate,
        attempt,
        qualityRepair,
        result: Result.fail(error, {
          status: 500,
          plan: candidate.plan,
          qualityRepair
        })
      });
    }
  }

  return { generatePresentation };
}

function createPresentationCandidateRenderer({ renderer, inspect, qualityGate, nowMs }) {
  return async function renderCandidate(candidate, attempt, context, qualityRepair, request) {
    const startedAt = nowMs();
    context.reportProgress?.({
      stage: "rendering",
      message: attempt > 1 ? "正在执行 PPT 安全重渲染。" : "正在生成可编辑 PPTX。",
      attempt
    });
    const primaryEnabled = Boolean(renderer.isPrimaryEnabled?.());
    const skipPrimaryRenderer = primaryEnabled && Boolean(context.externalPrimaryReserved);
    if (primaryEnabled && !skipPrimaryRenderer) {
      context.externalPrimaryReserved = true;
      await reportCheckpoint(
        context,
        request,
        "external_render_reserved",
        candidate,
        null,
        attempt,
        qualityRepair
      );
    }
    const rendered = await renderer.render(candidate.plan, {
      ...context,
      skipPrimaryRenderer
    });
    if (!rendered.ok) return Result.fail(rendered.error);
    const inspection = inspect(rendered.buffer, {
      expectedSlideCount: candidate.plan.slides.length
    });
    context.reportProgress?.({
      stage: "quality_postrender",
      message: "正在核对 PPTX 页数、标题、关键实体与数字。",
      attempt
    });
    const quality = await qualityGate.inspectRendered(candidate.plan, {
      buffer: rendered.buffer,
      inspection,
      renderer: rendered.renderer || "pptxgenjs",
      rendererWarning: rendered.warning || "",
      attempt,
      startedAt
    });
    if (!quality.ok) return Result.fail(quality.error);
    await reportCheckpoint(context, request, "quality_postrender", candidate, quality.report, attempt, qualityRepair, {
      renderer: rendered.renderer || "pptxgenjs",
      inspection
    });
    return Result.ok({
      ...rendered,
      inspection,
      qualityReport: quality.report
    });
  };
}

function toCandidate(request) {
  return {
    plan: request.plan,
    planningMode: request.planningMode || "deterministic",
    presentationWarnings: Array.isArray(request.presentationWarnings)
      ? request.presentationWarnings
      : (request.plan.presentationWarnings || [])
  };
}

function restoreGenerationState(request, context = {}) {
  const checkpoint = context.checkpointData?.presentationGeneration;
  if (checkpoint?.version !== PRESENTATION_GENERATION_REQUEST_VERSION) return null;
  if (String(checkpoint.checkpointKey || "") !== request.checkpointKey) return null;
  if (!checkpoint.plan || !Array.isArray(checkpoint.plan.slides)) return null;
  const qualityRepair = checkpoint.qualityRepair || null;
  return {
    candidate: {
      plan: checkpoint.plan,
      planningMode: checkpoint.planningMode || request.planningMode || "deterministic",
      presentationWarnings: checkpoint.plan.presentationWarnings || request.presentationWarnings || []
    },
    qualityRepair,
    repairAttempts: qualityRepair ? Math.max(1, Number(checkpoint.attempt || 1) - 1) : 0,
    externalPrimaryReserved: Boolean(checkpoint.externalPrimaryReserved)
  };
}

async function attemptRepair({
  request,
  candidate,
  report,
  phase,
  repairAttempts,
  maximumRepairAttempts
}) {
  if (repairAttempts >= maximumRepairAttempts || typeof request.repair !== "function") return null;
  const repaired = await request.repair({
    candidate,
    report,
    phase,
    attempt: repairAttempts + 1
  });
  if (!repaired?.candidate?.plan) return null;
  return {
    ...repaired,
    candidate: {
      ...repaired.candidate,
      presentationWarnings: repaired.candidate.plan.presentationWarnings
        || candidate.presentationWarnings
        || []
    }
  };
}

async function reportCheckpoint(
  context,
  request,
  stage,
  candidate,
  qualityReport,
  attempt,
  qualityRepair = null,
  artifact = null,
  failureReason = ""
) {
  const checkpoint = {
    version: PRESENTATION_GENERATION_REQUEST_VERSION,
    checkpointKey: request.checkpointKey,
    requestId: request.requestId,
    inputRevision: request.inputRevision,
    designVersion: request.designVersion,
    modelRevision: request.modelRevision,
    promptVersion: request.promptVersion,
    stage,
    attempt,
    plan: candidate.plan,
    planningMode: candidate.planningMode,
    qualityReport: qualityReport || null,
    qualityRepair,
    failureReason: String(failureReason || ""),
    externalPrimaryReserved: Boolean(context.externalPrimaryReserved),
    artifact: artifact ? {
      renderer: artifact.renderer || "",
      inspection: artifact.inspection || null
    } : null
  };
  if (typeof context.recordCheckpoint === "function") {
    await context.recordCheckpoint(checkpoint);
    return;
  }
  if (typeof context.checkpoint === "function") {
    await context.checkpoint({ presentationGeneration: checkpoint });
  }
}

async function retainFailureCheckpoint({
  context,
  request,
  candidate,
  attempt,
  qualityRepair,
  result
}) {
  try {
    await reportCheckpoint(
      context,
      request,
      "failed",
      candidate,
      result.qualityReport || null,
      attempt,
      qualityRepair,
      null,
      result.error
    );
    return result;
  } catch (checkpointError) {
    return Result.fail(result.error, {
      ...result,
      checkpointError: checkpointError?.message || String(checkpointError)
    });
  }
}

function dependencyFailure(result, candidate, qualityRepair) {
  return Result.fail(result.error, {
    status: 500,
    plan: candidate.plan,
    qualityRepair
  });
}

function qualityFailure(report, candidate, qualityRepair, describeQualityFailure) {
  return Result.fail(describeQualityFailure(report), {
    status: 500,
    plan: candidate.plan,
    qualityReport: report,
    qualityRepair
  });
}

function renderFailureReport(error) {
  return {
    blockingIssues: [{
      code: "presentation_render_failed",
      message: String(error || "PPT 渲染失败")
    }]
  };
}

function defaultQualityFailureDescription(report = {}) {
  const message = report.blockingIssues?.[0]?.message;
  return message ? `PPT 质量门未通过：${message}` : "PPT 质量门未通过";
}

module.exports = {
  DEFAULT_MAXIMUM_REPAIR_ATTEMPTS,
  DEFAULT_MINIMUM_SLIDES,
  createPresentationGenerationService
};
