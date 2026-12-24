"use strict";

const { Result } = require("../../shared/result.js");
const { safeFilename } = require("../entry-pdf-entry-rules.js");
const { buildEntryPresentationPlan } = require("./entry-presentation-plan-builder.js");
const { createEntryPresentationRenderer } = require("./entry-presentation-renderer.js");
const {
  PRESENTATION_GENERATION_REQUEST_VERSION,
  createPresentationModule,
  inspectPptxBuffer
} = require("../../presentation/index.js");
const { createEntryPresentationPlanCache } = require("./entry-presentation-plan-cache.js");
const { isAiPresentationCandidate } = require("./entry-presentation-ai-plan-service.js");
const {
  buildVcFallbackPresentationPlan
} = require("./entry-presentation-vc-fallback-plan-builder.js");
const { VC_PRESENTATION_PROFILE } = require("./entry-presentation-ai-plan-schema.js");
const {
  VC_PRESENTATION_DESIGN_VERSION
} = require("./presentation-vc-design-playbook.js");
const {
  finalizePresentationPlan
} = require("./presentation-plan-finalizer.js");
const {
  createPresentationQualityGateService,
  describePresentationQualityFailure
} = require("./presentation-quality-gate-service.js");
const {
  createPresentationSlideRemediationService
} = require("./presentation-slide-remediation-service.js");
const {
  classifyEntryPresentationCandidate
} = require("./entry-presentation-candidate-policy.js");
const {
  buildWeeklyFinancingPresentationDataset
} = require("./weekly-financing-presentation-dataset.js");
const { describeEntryPresentation } = require("./entry-presentation-revision.js");

const WEEKLY_FALLBACK_MAXIMUM_SLIDES = 16;

function createEntryPresentationService({
  readEntryPresentationBundle = null,
  buildPlan = buildEntryPresentationPlan,
  aiPlanService = null,
  planCache = createEntryPresentationPlanCache(),
  renderer = null,
  presentonRenderer = null,
  rendererGateway = null,
  inspect = inspectPptxBuffer,
  qualityGate = null,
  slideRemediationService = null,
  generationService = null,
  now = () => new Date()
} = {}) {
  const presentationGenerationService = generationService || createDefaultGenerationService({
    renderer,
    presentonRenderer,
    rendererGateway,
    inspect,
    qualityGate
  });
  const presentationSlideRemediationService = slideRemediationService
    || createPresentationSlideRemediationService();

  async function prepareEntryPresentation(entryId, context = {}) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId required", { status: 400 });
    if (typeof readEntryPresentationBundle !== "function") {
      return Result.fail("Entry presentation bundle reader unavailable", { status: 503 });
    }
    try {
      const bundle = await readEntryPresentationBundle(id);
      if (bundle?.unavailable) {
        return Result.fail("Entry presentation bundle reader unavailable", { status: 503 });
      }
      const entry = bundle?.entry;
      if (!entry) return Result.fail("条目不存在", { status: 404 });
      if (!hasPresentationContent(entry)) {
        return Result.fail("条目正文为空，无法生成 PPT", { status: 422 });
      }
      const state = bundle.state || { entries: [], sources: [] };
      const basisPlan = finalizePresentationPlan(buildPlan(entry, state, { now }), { entry });
      const identity = describeEntryPresentation(entry);
      const restored = restoreEntryPresentationPlan(context, identity);
      if (restored) return Result.ok({
        entry,
        bundle,
        basisPlan,
        identity,
        ...restored,
        cached: true,
        resumed: true
      });
      if (!isAiPresentationCandidate(entry)) {
        return Result.ok({ entry, plan: basisPlan, basisPlan, identity, planningMode: "deterministic", bundle });
      }
      const cacheProfile = `${VC_PRESENTATION_PROFILE}:${VC_PRESENTATION_DESIGN_VERSION}`;
      const force = Boolean(context.force);
      const cached = force ? null : planCache.get(entry, cacheProfile);
      if (cached?.plan) return Result.ok({
        entry,
        bundle,
        basisPlan,
        identity,
        ...cached,
        plan: finalizePresentationPlan(cached.plan, { entry }),
        cached: true
      });
      let aiFailure = "";
      const createPlan = async () => {
        if (!aiPlanService?.createPlan) return null;
        try {
          const generated = await aiPlanService.createPlan({ entry, state, basisPlan }, context);
          if (!generated.ok) {
            aiFailure = generated.error || "AI PPT 规划失败";
            return null;
          }
          return {
            plan: finalizePresentationPlan(generated.plan, { entry }),
            planningMode: "structured-ai",
            model: generated.model || "",
            investmentInsightCount: generated.investmentInsightCount || 0,
            warning: generated.insightWarning || "",
            generatedAt: generated.generatedAt || normalizeGeneratedAt(now())
          };
        } catch (error) {
          aiFailure = error?.message || String(error || "AI PPT 规划失败");
          return null;
        }
      };
      const planned = force
        ? await createPlan()
        : await planCache.getOrCreate(entry, cacheProfile, createPlan);
      if (planned?.plan) return Result.ok({
        entry,
        bundle,
        basisPlan,
        identity,
        ...planned,
        plan: finalizePresentationPlan(planned.plan, { entry }),
        cached: false
      });
      return Result.ok({
        entry,
        bundle,
        basisPlan,
        identity,
        plan: buildDeterministicFallbackPlan(entry, basisPlan),
        planningMode: "deterministic-fallback",
        warning: aiFailure || (aiPlanService ? "AI PPT 规划未产生有效结果" : "AI PPT 规划未配置")
      });
    } catch (error) {
      return Result.fail(error, { status: 500 });
    }
  }

  async function renderEntryPresentation(entryId, context = {}) {
    try {
      const prepared = await prepareEntryPresentation(entryId, context);
      if (!prepared.ok) return prepared;
      const { entry } = prepared;
      if (!Array.isArray(prepared.plan.slides) || prepared.plan.slides.length < 2) {
        return Result.fail("PPT 页面规划不完整", { status: 500 });
      }
      const rendered = await presentationGenerationService.generatePresentation({
        requestId: context.jobId || prepared.identity.jobId,
        checkpointKey: entryPresentationCheckpointKey(prepared.identity),
        inputRevision: prepared.identity.contentRevision,
        designVersion: prepared.identity.designVersion,
        modelRevision: prepared.model || prepared.planningMode || "deterministic",
        promptVersion: VC_PRESENTATION_DESIGN_VERSION,
        plan: prepared.plan,
        planningMode: prepared.planningMode,
        presentationWarnings: prepared.plan.presentationWarnings || [],
        repair: ({ candidate, report }) => repairQualityCandidate({
          prepared,
          report,
          candidate,
          slideRemediationService: presentationSlideRemediationService,
          now
        })
      }, context);
      if (!rendered.ok) return rendered;
      return Result.ok({
        buffer: rendered.buffer,
        filename: `${safeFilename(entry.title || "entry")}.pptx`,
        plan: rendered.plan,
        presentationWarnings: rendered.plan.presentationWarnings || [],
        planningMode: rendered.planningMode,
        renderer: rendered.renderer || "pptxgenjs",
        cached: Boolean(prepared.cached),
        warning: [prepared.warning, rendered.qualityRepair?.message, rendered.warning].filter(Boolean).join("；"),
        editPath: rendered.editPath || "",
        inspection: {
          bytes: rendered.inspection.bytes,
          slideCount: rendered.inspection.slideCount
        },
        qualityReport: rendered.qualityReport,
        qualityRepair: rendered.qualityRepair
      });
    } catch (error) {
      return Result.fail(error, { status: 500 });
    }
  }

  function invalidateEntryPresentation(entryId) {
    return planCache.invalidate(entryId);
  }

  return { invalidateEntryPresentation, prepareEntryPresentation, renderEntryPresentation };
}

function entryPresentationCheckpointKey(identity = {}) {
  return [identity.entryId, identity.contentRevision, identity.designVersion]
    .map((value) => String(value || "").trim())
    .join(":");
}

function restoreEntryPresentationPlan(context = {}, identity = {}) {
  const checkpoint = context.checkpointData?.presentationGeneration;
  if (checkpoint?.version !== PRESENTATION_GENERATION_REQUEST_VERSION) return null;
  if (String(checkpoint.checkpointKey || "") !== entryPresentationCheckpointKey(identity)) return null;
  if (!checkpoint.plan || !Array.isArray(checkpoint.plan.slides) || checkpoint.plan.slides.length < 2) return null;
  return {
    plan: checkpoint.plan,
    planningMode: checkpoint.planningMode || "deterministic",
    model: checkpoint.modelRevision || "",
    warning: "已从持久化 PPT checkpoint 恢复页面规划"
  };
}

function createDefaultGenerationService({
  renderer,
  presentonRenderer,
  rendererGateway,
  inspect,
  qualityGate
}) {
  return createPresentationModule({
    rendererGateway,
    primaryRenderer: presentonRenderer,
    fallbackRenderer: renderer || createEntryPresentationRenderer(),
    primaryName: "presenton",
    fallbackName: "pptxgenjs",
    describeFallback: ({ error }) => `Presenton 自动回退：${error}`,
    inspect,
    qualityGate: qualityGate || createPresentationQualityGateService(),
    describeQualityFailure: describePresentationQualityFailure
  });
}

function deterministicQualityFallback(prepared, report, candidate, now) {
  if (candidate.planningMode !== "structured-ai" || !prepared.basisPlan) return null;
  const plan = finalizePresentationPlan(buildDeterministicFallbackPlan(prepared.entry, prepared.basisPlan), {
    entry: prepared.entry
  });
  return {
    candidate: { plan, planningMode: "deterministic-quality-fallback" },
    qualityRepair: {
      attempted: true,
      attemptCount: 1,
      fromPlanningMode: candidate.planningMode,
      toPlanningMode: "deterministic-quality-fallback",
      reasonCodes: (report?.blockingIssues || []).map((issue) => issue.code),
      repairedAt: normalizeGeneratedAt(now()),
      message: `PPT 质量门自动回退：${describePresentationQualityFailure(report)}`
    }
  };
}

function buildDeterministicFallbackPlan(entry = {}, basisPlan = {}) {
  const candidate = classifyEntryPresentationCandidate(entry);
  const weekly = candidate?.period === "weekly";
  return buildVcFallbackPresentationPlan(basisPlan, {
    maximumSlides: weekly ? WEEKLY_FALLBACK_MAXIMUM_SLIDES : undefined,
    dataset: candidate ? buildWeeklyFinancingPresentationDataset(entry) : {}
  });
}

async function repairQualityCandidate({
  prepared,
  report,
  candidate,
  slideRemediationService,
  now
}) {
  const targeted = await slideRemediationService?.repair?.({
    plan: candidate.plan,
    report,
    entry: prepared.entry
  });
  if (targeted?.ok) {
    const planningMode = `${candidate.planningMode}-page-repair`;
    return {
      candidate: { plan: targeted.plan, planningMode },
      qualityRepair: {
        ...targeted.repair,
        fromPlanningMode: candidate.planningMode,
        toPlanningMode: planningMode
      }
    };
  }
  return deterministicQualityFallback(prepared, report, candidate, now);
}

function hasPresentationContent(entry = {}) {
  if (String(entry.summary || entry.companyIntro || "").trim()) return true;
  return Object.values(entry.sections || {}).some((value) => String(value || "").trim())
    || Object.values(entry.formattedSections || {}).some(Boolean);
}

function normalizeGeneratedAt(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value || "") : date.toISOString();
}

module.exports = {
  WEEKLY_FALLBACK_MAXIMUM_SLIDES,
  buildDeterministicFallbackPlan,
  createEntryPresentationService,
  entryPresentationCheckpointKey,
  hasPresentationContent
};
