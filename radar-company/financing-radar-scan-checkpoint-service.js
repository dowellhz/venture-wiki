"use strict";
const { buildPipelineInputRevision } = require("../shared/pipeline-stage-checkpoint-service.js");

const { buildFinancingQueries, DISCOVERY_DEFAULTS } = require("./financing-discovery-source-utils.js");

function createFinancingRadarScanCheckpointService({ store }) {
  function open(job, config) {
    const identity = { taskId: job.id, designVersion: "scan-discovery-v1", promptVersion: "financing-discovery-v1",
      modelRevision: config.extractionModel || "unconfigured" };
    const revision = buildPipelineInputRevision({ ...identity,
      searchRuntimeRevision: config.searchRuntimeRevision,
      queries: buildFinancingQueries(config).slice(0, Math.max(1, config.maxSearchQueries || DISCOVERY_DEFAULTS.maxSearchQueries)),
      extractionMaxPages: config.extractionMaxPages, extractionPageChars: config.extractionPageChars,
      extractionTotalChars: config.extractionTotalChars,
      lookbackDays: config.lookbackDays, configuredSearchEnabled: config.configuredSearchEnabled,
      maxSearchQueries: config.maxSearchQueries, maxCandidatePages: config.maxCandidatePages,
      itjuziRssEnabled: config.itjuziRssEnabled, itjuziRssUrl: config.itjuziRssUrl,
      extractionModel: config.extractionModel, extractionBaseUrl: config.extractionBaseUrl });
    const executionAttempt = job.checkpoint?.scanExecution?.attempts ?? 0;
    if (!Number.isSafeInteger(executionAttempt) || executionAttempt < 0 || executionAttempt > 3) throw new Error("扫描执行次数无效");
    let saved = compatibleArtifact(job.checkpoint?.radarScanArtifacts || {}, revision, executionAttempt);
    const artifactRevision = executionAttempt ? buildPipelineInputRevision({ inputRevision: revision, executionAttempt }) : revision;
    let uncertain = false;
    const stages = structuredClone(job.checkpoint?.radarScanStageArtifacts || {});
    let unitQueue = Promise.resolve();
    function runSearchUnit(input, action, options = {}) {
      const next = unitQueue.then(() => runStage("search-unit", {
        runtimeRevision: config.searchRuntimeRevision, ...input
      }, action, options));
      unitQueue = next.catch(() => {});
      return next;
    }
    async function runStage(stage, input, action, options = {}) {
      if (!["search", "extraction", "rss", "search-unit"].includes(stage) || uncertain) throw new Error("扫描子阶段无效或写入结果待确认");
      const stageIdentity = { taskId: job.id, stage, designVersion: "scan-stages-v1",
        promptVersion: stage === "extraction" ? "financing-discovery-v1" : "none",
        modelRevision: stage === "extraction" ? config.extractionModel || "unconfigured" : "source-fetch" };
      const inputRevision = buildPipelineInputRevision({ ...stageIdentity, input });
      const storageRevision = stage === "search" && executionAttempt
        ? buildPipelineInputRevision({ inputRevision, executionAttempt }) : inputRevision;
      const key = `${stage}:${storageRevision}`;
      const prior = stage === "search" ? compatibleSearchArtifact(stages, inputRevision, executionAttempt) : stages[key];
      if (prior !== undefined) {
        if (prior?.version !== 1 || prior.identity?.inputRevision !== inputRevision || prior.data === undefined) {
          throw new Error("扫描子阶段历史产物无效，需要显式修复");
        }
        if (!(stage === "search" && prior.outcome === "partial" && prior.data.queryResumeSupported === true
          && executionAttempt > (prior.executionAttempt ?? 0))) return structuredClone(prior.data);
      }
      if (stage === "search" && Object.keys(stages).filter(key => key.startsWith("search:")).length >= 3) {
        throw Object.assign(new Error("搜索阶段 checkpoint 版本达到上限"), { code: "RADAR_SCAN_ARTIFACT_LIMIT" });
      }
      if (stage === "search-unit" && Object.keys(stages).filter(key => key.startsWith("search-unit:")).length >= 128) {
        throw Object.assign(new Error("搜索单元 checkpoint 数量达到上限"), { code: "RADAR_SCAN_ARTIFACT_LIMIT" });
      }
      const data = await action();
      if (data === undefined) throw new Error("扫描子阶段未产生可保存结果");
      if (stage === "search-unit" && options.shouldPersist && !options.shouldPersist(data)) return structuredClone(data);
      const record = { version: 1, identity: { ...stageIdentity, inputRevision }, data,
        ...(stage === "search" ? { executionAttempt } : {}),
        outcome: data?.providerFailures?.length ? "partial" : "completed",
        completedAt: new Date().toISOString() };
      try {
        const result = await store.saveRadarScanArtifact({ jobId: job.id, leaseId: job.leaseId }, {
          revision: storageRevision, stage, artifact: record
        });
        if (!result?.ok || result.artifact?.identity?.inputRevision !== inputRevision || result.artifact.data === undefined
          || stage === "search" && result.artifact.executionAttempt !== executionAttempt) {
          throw Object.assign(new Error(result?.error || "扫描子阶段保存未确认"), { code: result?.code });
        }
        stages[key] = structuredClone(result.artifact);
        return structuredClone(result.artifact.data);
      } catch (error) { uncertain = true; throw error; }
    }
    return {
      runStage,
      runSearchUnit,
      canResume: () => Boolean(saved?.discovery?.ok === false && executionAttempt > (saved.executionAttempt ?? 0)),
      restore: () => {
        if (saved !== undefined && (!valid(saved) || saved.identity?.inputRevision !== revision)) throw new Error("扫描阶段历史产物无效，需要显式修复");
        return saved ? structuredClone(saved) : null;
      },
      save: async artifact => {
        if (uncertain || !valid(artifact)) throw new Error("扫描阶段产物无效或写入结果待确认");
        if (saved?.discovery?.ok === true) throw new Error("已完成的扫描产物不能覆盖");
        try {
          const record = { ...artifact, executionAttempt, identity: { ...identity, inputRevision: revision } };
          const result = await store.saveRadarScanArtifact({ jobId: job.id, leaseId: job.leaseId }, { revision: artifactRevision, artifact: record });
          if (!result?.ok || !valid(result.artifact) || result.artifact.identity?.inputRevision !== revision
            || result.artifact.executionAttempt !== executionAttempt) throw Object.assign(new Error(result?.error || "扫描阶段保存未确认"), { code: result?.code });
          saved = structuredClone(result.artifact);
          return structuredClone(saved);
        } catch (error) { uncertain = true; throw error; }
      }
    };
  }
  return { open };
}
function compatibleArtifact(history, revision, executionAttempt) {
  const candidates = Object.entries(history).filter(([key, value]) => key === revision || value?.identity?.inputRevision === revision)
    .map(([, value]) => value);
  for (const value of candidates) {
    const attempt = value?.executionAttempt ?? 0;
    if (!valid(value) || value.identity?.inputRevision !== revision || !Number.isSafeInteger(attempt)
      || attempt < 0 || attempt > executionAttempt) throw new Error("扫描阶段历史产物或执行次数无效，需要显式修复");
  }
  candidates.sort((a, b) => (b.executionAttempt ?? 0) - (a.executionAttempt ?? 0));
  const selected = candidates.find(value => value.discovery?.ok === true) || candidates[0];
  return selected ? structuredClone(selected) : undefined;
}
function compatibleSearchArtifact(history, revision, executionAttempt) {
  const values = Object.entries(history).filter(([key, value]) => key === `search:${revision}`
    || key.startsWith("search:") && value?.identity?.inputRevision === revision).map(([, value]) => value);
  for (const value of values) {
    const attempt = value?.executionAttempt ?? 0;
    if (value?.version !== 1 || value.identity?.inputRevision !== revision || value.data === undefined
      || !Number.isSafeInteger(attempt) || attempt < 0 || attempt > executionAttempt) {
      throw new Error("搜索阶段历史产物或执行次数无效，需要显式修复");
    }
  }
  values.sort((a, b) => (b.executionAttempt ?? 0) - (a.executionAttempt ?? 0));
  return values.find(value => value.outcome === "completed") || values[0];
}
function valid(value) {
  return value?.version === 1 && Array.isArray(value.candidates) && typeof value.startedAt === "string"
    && Number.isFinite(Date.parse(value.startedAt));
}
module.exports = { createFinancingRadarScanCheckpointService };
