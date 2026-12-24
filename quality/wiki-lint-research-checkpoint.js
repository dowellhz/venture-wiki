"use strict";
const { buildPipelineInputRevision, createPipelineStageCheckpointService } = require("../shared/pipeline-stage-checkpoint-service.js");
const { sourceRecordVersion } = require("../shared/source-record-version.js");

function createWikiLintResearchCheckpoint({ context, plan, queries, limits, now }) {
  if (!context.modelCallBudget) return null;
  if (!context.radarBusinessTaskId || typeof context.checkpoint !== "function") throw new Error("补检索 checkpoint 缺少稳定任务或持久化回调");
  const web = plan.strategy === "web_research";
  if (web && !String(context.researchConfigRevision || "").trim()) throw new Error("预算内补检索缺少检索配置版本");
  const sourceIds = new Set(context.entry?.sourceIds || []);
  const sourceVersions = web ? [] : (context.sources || []).filter(source => sourceIds.has(source.id))
    .map(source => ({ id: source.id, version: sourceRecordVersion(source) })).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const checkpoint = createPipelineStageCheckpointService({ context, namespace: "wikiLintResearch",
    taskId: context.radarBusinessTaskId, requireConfirmation: true,
    inputRevision: buildPipelineInputRevision({ findingId: plan.findingId, targetId: plan.targetId,
      title: plan.title, category: plan.category, strategy: plan.strategy, queries, limits,
      sourceIds: web ? [] : [...sourceIds].sort(), sourceVersions }),
    modelRevision: web ? context.researchConfigRevision : "existing-sources-v1",
    designVersion: "wiki-lint-research-v1", promptVersion: "research-bundle-v1", stages: ["researched"], now
  });
  function validate(result) {
    if (!result || typeof result.ok !== "boolean" || result.bundle?.findingId !== plan.findingId
      || result.bundle?.targetId !== plan.targetId || result.bundle?.strategy !== plan.strategy
      || !Array.isArray(result.bundle?.sources) || !Array.isArray(result.bundle?.urls)
      || (result.ok && (result.bundle.status !== "succeeded" || !result.bundle.sources.length))
      || result.bundle.sources.some(source => !source || typeof source.text !== "string" || !source.text.trim())) {
      throw new Error("检索 checkpoint 产物结构或归属无效");
    }
    if (Buffer.byteLength(JSON.stringify(result), "utf8") > 262144) throw new Error("检索 checkpoint 超出 256 KiB 上限");
  }
  return {
    restore() {
      const result = checkpoint.restore("researched")?.result;
      if (!result) return null;
      validate(result);
      if (!result.ok) throw new Error("失败检索不能作为已完成产物恢复");
      return structuredClone(result);
    },
    async save(result) {
      validate(result);
      if (result.ok) await checkpoint.save("researched", { result: structuredClone(result) });
      else await checkpoint.saveFailure(result.error || "no-research-sources", {
        nextStep: "researched", partialStage: { name: "researched", artifact: { result: structuredClone(result) } }
      });
    }
  };
}

module.exports = { createWikiLintResearchCheckpoint };
