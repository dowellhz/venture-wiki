"use strict";
const { createDerivedArtifactDescriptor } = require("../shared/derived-artifact-model.js");
const { isOperationBudgetExceededError } = require("../shared/operation-time-budget.js");
const { timingMeta } = require("./ingest-utils.js");
const FINANCING_SUPPLEMENT_TARGET_SECTIONS = Object.freeze(["本轮融资", "融资历史"]);

async function completeFinancingAnalysis({ state, repo, material, options, sourceId, context, analysisResult, resume = {}, restored = false }, deps) {
  const { analyzeDraftStep, maybeSupplementNewCompanyFinancing, retainGeneratedResults, timeCompanyGeneration, audit } = deps;
  const manager = resume.checkpointManager, key = resume.checkpointKey;
  const { executionLease, ...analysisOptions } = options;
  const { text, path, publicPages, supportingSources, researchPlan, companyIngestCandidate, generationInstructions, sourcePriority } = material;
  const input = createDerivedArtifactDescriptor({ artifactType: "financing-supplement", transformKey: "company-financing-analysis",
    transformVersion: 1, dependencies: { analysisOptions, analysisResult, sourceId, text, path, publicPages, supportingSources,
      researchPlan, companyIngestCandidate, generationInstructions, sourcePriority } });
  let saved = manager?.getMaterial?.(key)?.financingSupplementStage;
  if (saved && (!validStageContent(saved) || saved.version !== 1 || saved.inputRevision !== input.revision
    || !["searched", "analyzed"].includes(saved.status) || !saved.material
    || (saved.status === "analyzed" && (!saved.analysisResult?.draft || saved.analysisResult.draft.id !== analysisResult.draft?.id || saved.analysisResult.source?.id !== sourceId)))) {
    throw Object.assign(new Error("融资补搜恢复点与当前输入不兼容，保留已有草稿并等待核对"), {
      code: "FINANCING_ANALYSIS_CHECKPOINT_CONFLICT", retryable: false
    });
  }
  if (saved?.status === "analyzed") {
    Object.assign(material, saved.material);
    await retainGeneratedResults?.([saved.analysisResult], options);
    return saved.analysisResult;
  }
  if (restored) await retainGeneratedResults?.([analysisResult], options);
  if (saved) Object.assign(material, saved.material);
  else {
    const supplemental = await timeCompanyGeneration("maybeSupplementNewCompanyFinancing", "生成后融资历史补搜检查", context,
      timingMeta(material.companyName || options.companyName || "", material, { draftId: analysisResult.draft?.id || "" }),
      () => maybeSupplementNewCompanyFinancing({ material, draft: analysisResult.draft, title: analysisResult.title, context }));
    saved = await saveStage({ version: 1, inputRevision: input.revision, status: "searched", supplemental, material: structuredClone(material) });
  }
  if (!saved.supplemental?.changed) return analysisResult;
  const skip = reason => audit.record("ingest.financing_round_supplement.targeted_analysis_skipped", {
    actor: "系统", title: analysisResult.title || material.companyName || material.title || "",
    reason, budget: context.companyGenerationBudget.snapshot()
  });
  if (context.companyGenerationBudget.expired()) {
    await skip("company_generation_time_budget"); return analysisResult;
  }
  const targetedContext = buildFinancingSupplementAnalysisContext({ context, material, supplemental: saved.supplemental, analysisResult });
  let updated;
  try {
    updated = await timeCompanyGeneration("reanalyzeAfterFinancingSupplement", "补搜后定点更新融资字段", targetedContext,
      timingMeta(material.companyName || options.companyName || "", material),
      () => analyzeDraftStep.analyzeAndBuildDraft({ state, repo, material, options, sourceId,
        draftId: analysisResult.draft?.id, context: targetedContext }));
  } catch (error) {
    if (!isOperationBudgetExceededError(error)) throw error;
    await skip(error.message); return analysisResult;
  }
  await retainGeneratedResults?.([updated], options);
  await saveStage({ ...saved, status: "analyzed", analysisResult: updated, material: structuredClone(material) });
  return updated;

  async function saveStage(value) {
    const { contentRevision, ...body } = value;
    const snapshot = structuredClone(body);
    const record = { ...snapshot, contentRevision: stageRevision(snapshot) };
    await manager?.patchMaterial?.(key, { financingSupplementStage: record });
    return record;
  }
}

function stageRevision(stage) {
  return createDerivedArtifactDescriptor({ artifactType: "financing-supplement-result",
    transformKey: "company-financing-analysis", transformVersion: 1, dependencies: stage }).revision;
}
function validStageContent(saved) {
  const { contentRevision, ...body } = saved;
  return contentRevision === stageRevision(body);
}

function buildFinancingSupplementAnalysisContext({
  context = {},
  material = {},
  supplemental = {},
  analysisResult = {}
} = {}) {
  const supplementText = String(supplemental.supplementText || "").trim();
  return {
    ...context,
    restrictAnalysisToTargetFields: true,
    analysisTargetSections: [...FINANCING_SUPPLEMENT_TARGET_SECTIONS],
    analysisFallback: analysisResult.analysis || null,
    analysisMaterialOverride: {
      ...material,
      text: supplementText || material.text,
      publicPages: Array.isArray(supplemental.pages) ? supplemental.pages : [],
      sourcePriority: "public-supplement"
    }
  };
}

module.exports = { completeFinancingAnalysis, buildFinancingSupplementAnalysisContext, FINANCING_SUPPLEMENT_TARGET_SECTIONS };
