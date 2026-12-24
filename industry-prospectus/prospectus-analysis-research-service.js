"use strict";

const { Result } = require("../shared/result.js");
const { buildFallbackResearchPlan } = require("./prospectus-external-research-service.js");
const { buildFallbackResearchDossier } = require("./prospectus-research-dossier-service.js");

function createProspectusAnalysisResearchService({
  externalResearchService = null,
  researchDossierService = null,
  researchCheckpointService = null,
  audit
} = {}) {
  async function prepare(input = {}, context = {}, metadata = {}) {
    const restored = researchCheckpointService?.restore?.(input.researchCheckpoint, metadata);
    if (restored) {
      reportRestore(context, restored);
      return { ...restored, restored: true };
    }
    const research = externalResearchService?.researchProspectus
      ? await externalResearchService.researchProspectus(input, context)
      : { researchPlan: buildFallbackResearchPlan(metadata), externalSources: [] };
    const { researchPlan, externalSources } = research;
    const dossierResult = researchDossierService?.buildDossier
      ? await researchDossierService.buildDossier({ ...input, metadata, researchPlan, externalSources }, context)
      : Result.fail("结构化尽调服务未配置");
    if (dossierResult.ok) {
      return { researchPlan, externalSources, researchDossier: dossierResult.dossier, restored: false };
    }
    await audit?.record("industry.prospectus.research_dossier.failed", {
      companyName: metadata.companyName || "",
      reason: dossierResult.error || "结构化尽调服务未配置"
    });
    context.reportProgress?.({
      stage: "prospectus-evidence-dossier",
      stageIndex: 4,
      status: "warning",
      message: "结构化证据档案生成失败，已降级为可审计档案并继续成稿。",
      detail: `${dossierResult.error || "结构化尽调服务未配置"}；外部结论将降低置信度。`,
      monitor: { kind: "prospectus", activity: "evidence_dossier", failed: false, degraded: true, failClosed: false }
    });
    return {
      researchPlan,
      externalSources,
      researchDossier: buildFallbackResearchDossier({ ...input, metadata, researchPlan, externalSources }),
      restored: false
    };
  }

  async function persistCheckpoint(input = {}, context = {}) {
    if (input.restored || !researchCheckpointService?.persist) return;
    try {
      const checkpoint = await researchCheckpointService.persist(input);
      const persisted = checkpoint?.ok !== false;
      await audit?.record("industry.prospectus.research_checkpoint.completed", {
        prospectusId: input.prospectusId || "",
        companyName: input.metadata?.companyName || "",
        persisted,
        reason: persisted ? "" : checkpoint.error || "研究检查点写入失败",
        externalSourceCount: input.externalSources?.length || 0,
        evidenceCount: input.researchDossier?.evidence?.length || 0
      });
      reportPersist(context, input, {
        persisted,
        reason: checkpoint?.error || ""
      });
    } catch (error) {
      await audit?.record("industry.prospectus.research_checkpoint.failed", {
        prospectusId: input.prospectusId || "",
        companyName: input.metadata?.companyName || "",
        reason: error.message || String(error)
      });
      reportPersist(context, input, {
        persisted: false,
        reason: error.message || String(error)
      });
    }
  }

  return { prepare, persistCheckpoint };
}

function reportRestore(context, restored) {
  context.reportProgress?.({
    stage: "prospectus-research-checkpoint",
    stageIndex: 4,
    status: "success",
    message: "已恢复招股书公开搜索与证据档案，继续生成报告。",
    detail: `${restored.externalSources.length} 条外部来源；${restored.researchDossier.evidence?.length || 0} 条结构化证据；无需重复搜索。`,
    monitor: {
      kind: "prospectus",
      activity: "research_checkpoint_restore",
      sourceCount: restored.externalSources.length,
      evidenceCount: restored.researchDossier.evidence?.length || 0,
      reused: true
    }
  });
}

function reportPersist(context, input, { persisted, reason }) {
  context.reportProgress?.({
    stage: "prospectus-research-checkpoint",
    stageIndex: 4,
    status: persisted ? "success" : "warning",
    message: persisted ? "公开搜索与证据档案已保存，可从此处断点续跑。" : "公开搜索已完成，但研究检查点保存失败。",
    detail: persisted
      ? `${input.externalSources?.length || 0} 条外部来源；${input.researchDossier?.evidence?.length || 0} 条结构化证据。`
      : `${reason || "存储服务不可用"}；本次仍继续生成，不作为质量阻断。`,
    monitor: {
      kind: "prospectus",
      activity: "research_checkpoint_persist",
      sourceCount: input.externalSources?.length || 0,
      evidenceCount: input.researchDossier?.evidence?.length || 0,
      failed: false,
      persisted
    }
  });
}

module.exports = {
  createProspectusAnalysisResearchService
};
