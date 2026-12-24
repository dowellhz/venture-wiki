"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { Result } = require("../shared/result.js");
const {
  createPresentationGenerationService
} = require("../presentation/presentation-generation-service.js");

test("presentation generation module renders a caller-owned plan", async () => {
  const checkpoints = [];
  const plan = validPlan("original");
  const service = createPresentationGenerationService({
    renderer: {
      render: async (candidate) => Result.ok({
        buffer: Buffer.from("pptx"),
        renderer: "mock-renderer",
        renderedPlan: candidate
      })
    },
    inspect: (buffer, options) => Result.ok({
      bytes: buffer.length,
      slideCount: options.expectedSlideCount
    }),
    qualityGate: passingQualityGate(),
    nowMs: () => 100
  });

  const result = await service.generatePresentation({
    plan,
    planningMode: "caller-plan"
  }, {
    recordCheckpoint: async (checkpoint) => checkpoints.push(checkpoint)
  });

  assert.equal(result.ok, true);
  assert.equal(result.plan, plan);
  assert.equal(result.planningMode, "caller-plan");
  assert.equal(result.renderer, "mock-renderer");
  assert.equal(result.inspection.slideCount, 2);
  assert.deepEqual(checkpoints.map((item) => item.stage), [
    "quality_preflight",
    "quality_postrender",
    "completed"
  ]);
});

test("presentation generation module performs at most one caller-provided repair", async () => {
  const renderedPlans = [];
  const checkpoints = [];
  const original = validPlan("original");
  const repaired = validPlan("repaired");
  let repairCount = 0;
  const service = createPresentationGenerationService({
    renderer: {
      render: async (plan) => {
        renderedPlans.push(plan);
        return Result.ok({ buffer: Buffer.from("pptx"), renderer: "mock-renderer" });
      }
    },
    inspect: () => Result.ok({ bytes: 4, slideCount: 2 }),
    qualityGate: {
      inspectPlan: () => Result.ok({ report: passedReport() }),
      inspectRendered: async (plan) => Result.ok({
        report: plan === original
          ? failedReport("presentation_text_overlap", "页面元素重叠")
          : passedReport()
      })
    }
  });

  const result = await service.generatePresentation({
    plan: original,
    planningMode: "structured-ai",
    repair: async ({ phase, attempt }) => {
      repairCount += 1;
      assert.equal(phase, "post_render");
      assert.equal(attempt, 1);
      return {
        candidate: { plan: repaired, planningMode: "structured-ai-page-repair" },
        qualityRepair: { attempted: true, attemptCount: 1, scope: "single-slide-layout" }
      };
    }
  }, {
    recordCheckpoint: async (checkpoint) => checkpoints.push(checkpoint)
  });

  assert.equal(result.ok, true);
  assert.equal(repairCount, 1);
  assert.deepEqual(renderedPlans, [original, repaired]);
  assert.equal(result.plan, repaired);
  assert.equal(result.planningMode, "structured-ai-page-repair");
  assert.equal(result.qualityRepair.scope, "single-slide-layout");
  const repairedPostrender = checkpoints.find((item) => (
    item.stage === "quality_postrender" && item.attempt === 2
  ));
  assert.equal(repairedPostrender.qualityRepair.scope, "single-slide-layout");
});

test("presentation generation module returns the best visible plan when quality blocks publishing", async () => {
  const plan = validPlan("blocked");
  let checkpointData = null;
  const service = createPresentationGenerationService({
    renderer: { render: async () => Result.ok({ buffer: Buffer.from("pptx") }) },
    inspect: () => Result.ok({ bytes: 4, slideCount: 2 }),
    qualityGate: {
      inspectPlan: () => Result.ok({ report: failedReport("presentation_density", "页面过密") }),
      inspectRendered: async () => Result.ok({ report: passedReport() })
    },
    describeQualityFailure: (report) => report.blockingIssues[0].message
  });

  const result = await service.generatePresentation({ plan }, {
    checkpoint: async (patch) => { checkpointData = patch; }
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, "页面过密");
  assert.equal(result.plan, plan);
  assert.equal(result.qualityReport.status, "failed");
  assert.equal(checkpointData.presentationGeneration.stage, "failed");
  assert.equal(checkpointData.presentationGeneration.plan, plan);
  assert.equal(checkpointData.presentationGeneration.failureReason, "页面过密");
});

test("presentation generation module rejects incomplete plans before rendering", async () => {
  let renderCount = 0;
  const service = createPresentationGenerationService({
    renderer: { render: async () => { renderCount += 1; } },
    inspect: () => Result.ok(),
    qualityGate: passingQualityGate()
  });

  const result = await service.generatePresentation({ plan: { slides: [{ kind: "cover" }] } });

  assert.equal(result.ok, false);
  assert.equal(result.status, 422);
  assert.equal(renderCount, 0);
});

test("presentation generation module persists compact stages through a job checkpoint context", async () => {
  const persisted = [];
  const service = createPresentationGenerationService({
    renderer: {
      render: async () => Result.ok({ buffer: Buffer.from("pptx"), renderer: "mock-renderer" })
    },
    inspect: () => Result.ok({ bytes: 4, slideCount: 2 }),
    qualityGate: passingQualityGate()
  });

  const result = await service.generatePresentation({ plan: validPlan("checkpoint") }, {
    checkpoint: async (patch) => persisted.push(patch)
  });

  assert.equal(result.ok, true);
  assert.deepEqual(persisted.map((patch) => patch.presentationGeneration.stage), [
    "quality_preflight",
    "quality_postrender",
    "completed"
  ]);
  assert.equal(persisted.at(-1).presentationGeneration.artifact.renderer, "mock-renderer");
  assert.equal("buffer" in persisted.at(-1).presentationGeneration.artifact, false);
});

test("presentation generation module resumes a repaired plan from a compatible checkpoint", async () => {
  const original = validPlan("resume-original");
  const repaired = validPlan("resume-repaired");
  let checkpointData = null;
  let repairCalls = 0;
  const renderedPlans = [];
  const attempts = [];
  const qualityGate = {
    inspectPlan: (_plan, context) => {
      attempts.push(context.attempt);
      return Result.ok({ report: passedReport() });
    },
    inspectRendered: async (plan) => Result.ok({
      report: plan === original
        ? failedReport("presentation_text_overlap", "页面元素重叠")
        : passedReport()
    })
  };
  const service = createPresentationGenerationService({
    renderer: {
      render: async (plan) => {
        renderedPlans.push(plan);
        return Result.ok({ buffer: Buffer.from("pptx"), renderer: "mock-renderer" });
      }
    },
    inspect: () => Result.ok({ bytes: 4, slideCount: 2 }),
    qualityGate
  });
  const request = {
    requestId: "resume-job",
    checkpointKey: "resume-key",
    inputRevision: "input-1",
    designVersion: "design-1",
    modelRevision: "model-1",
    promptVersion: "prompt-1",
    plan: original,
    planningMode: "structured-ai",
    repair: async () => {
      repairCalls += 1;
      return {
        candidate: { plan: repaired, planningMode: "structured-ai-page-repair" },
        qualityRepair: { attempted: true, attemptCount: 1, scope: "single-slide-layout" }
      };
    }
  };
  const first = await service.generatePresentation(request, {
    checkpoint: async (patch) => { checkpointData = patch; }
  });
  assert.equal(first.ok, true);
  assert.equal(repairCalls, 1);

  renderedPlans.length = 0;
  attempts.length = 0;
  const resumed = await service.generatePresentation(request, {
    checkpointData,
    checkpoint: async (patch) => { checkpointData = patch; }
  });

  assert.equal(resumed.ok, true);
  assert.equal(repairCalls, 1);
  assert.deepEqual(renderedPlans, [repaired]);
  assert.deepEqual(attempts, [2]);
  assert.equal(resumed.planningMode, "structured-ai-page-repair");
});

test("presentation generation reserves one external renderer attempt before dispatch", async () => {
  const checkpoints = [];
  let primaryCalls = 0;
  const service = createPresentationGenerationService({
    renderer: {
      isPrimaryEnabled: () => true,
      render: async () => {
        primaryCalls += 1;
        return Result.ok({ buffer: Buffer.from("pptx"), renderer: "presenton" });
      }
    },
    inspect: () => Result.ok({ bytes: 4, slideCount: 2 }),
    qualityGate: passingQualityGate()
  });

  const result = await service.generatePresentation({
    requestId: "external-job",
    checkpointKey: "external-key",
    plan: validPlan("external")
  }, {
    recordCheckpoint: async (checkpoint) => checkpoints.push(checkpoint)
  });

  assert.equal(result.ok, true);
  assert.equal(primaryCalls, 1);
  assert.deepEqual(checkpoints.map((item) => item.stage), [
    "quality_preflight",
    "external_render_reserved",
    "quality_postrender",
    "completed"
  ]);
  assert.equal(checkpoints[1].externalPrimaryReserved, true);
  assert.equal(checkpoints.at(-1).externalPrimaryReserved, true);
});

test("presentation generation does not repeat an externally reserved render after recovery", async () => {
  const plan = validPlan("external-resume");
  const request = {
    requestId: "external-resume-job",
    checkpointKey: "external-resume-key",
    inputRevision: "input-1",
    designVersion: "design-1",
    modelRevision: "model-1",
    promptVersion: "prompt-1",
    plan
  };
  let primaryCalls = 0;
  let fallbackCalls = 0;
  const gateway = require("../presentation/presentation-renderer-gateway.js")
    .createPresentationRendererGateway({
      primary: {
        isEnabled: () => true,
        render: async () => {
          primaryCalls += 1;
          return Result.ok({ buffer: Buffer.from("primary") });
        }
      },
      fallback: {
        render: async () => {
          fallbackCalls += 1;
          return Result.ok({ buffer: Buffer.from("fallback") });
        }
      },
      primaryName: "presenton",
      fallbackName: "pptxgenjs"
    });
  const service = createPresentationGenerationService({
    renderer: gateway,
    inspect: () => Result.ok({ bytes: 8, slideCount: 2 }),
    qualityGate: passingQualityGate()
  });

  const result = await service.generatePresentation(request, {
    checkpointData: {
      presentationGeneration: {
        version: 1,
        checkpointKey: request.checkpointKey,
        stage: "external_render_reserved",
        attempt: 1,
        plan,
        planningMode: "structured-ai",
        externalPrimaryReserved: true
      }
    },
    checkpoint: async () => {}
  });

  assert.equal(result.ok, true);
  assert.equal(result.renderer, "pptxgenjs");
  assert.equal(primaryCalls, 0);
  assert.equal(fallbackCalls, 1);
  assert.match(result.warning, /不重复调用/);
});

test("presentation generation does not dispatch externally when reservation persistence fails", async () => {
  let renderCalls = 0;
  const service = createPresentationGenerationService({
    renderer: {
      isPrimaryEnabled: () => true,
      render: async () => {
        renderCalls += 1;
        return Result.ok({ buffer: Buffer.from("unexpected") });
      }
    },
    inspect: () => Result.ok({ bytes: 10, slideCount: 2 }),
    qualityGate: passingQualityGate()
  });

  const result = await service.generatePresentation({
    requestId: "reservation-failure-job",
    checkpointKey: "reservation-failure-key",
    plan: validPlan("reservation-failure")
  }, {
    recordCheckpoint: async (checkpoint) => {
      if (checkpoint.stage === "external_render_reserved") {
        throw new Error("checkpoint unavailable");
      }
    }
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /checkpoint unavailable/);
  assert.equal(renderCalls, 0);
});

function validPlan(label) {
  return {
    title: label,
    presentationWarnings: [{ code: "sample_warning" }],
    slides: [
      { slideId: `${label}-cover`, kind: "cover", title: label },
      { slideId: `${label}-content`, kind: "bullets", title: "结论", bullets: ["证据"] }
    ]
  };
}

function passingQualityGate() {
  return {
    inspectPlan: () => Result.ok({ report: passedReport() }),
    inspectRendered: async () => Result.ok({ report: passedReport() })
  };
}

function passedReport() {
  return { ok: true, status: "passed", issues: [], blockingIssues: [], metrics: {} };
}

function failedReport(code, message) {
  const issue = { code, message, blocking: true };
  return { ok: false, status: "failed", issues: [issue], blockingIssues: [issue], metrics: {} };
}
