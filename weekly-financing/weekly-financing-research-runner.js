"use strict";

const { resultFail } = require("../shared/result.js");
const {
  compactResearchResult,
  createResearchInputRevision,
  digestPaths
} = require("./weekly-financing-service-utils.js");
const {
  createWeeklyFinancingResearchTraceService
} = require("./weekly-financing-research-trace-service.js");

function createWeeklyFinancingResearchRunner({
  researchService,
  storage,
  now = () => new Date().toISOString()
} = {}) {
  if (!researchService?.runWeeklyFinancingResearch) throw new Error("周报研究服务不可用");
  if (!storage?.readJson || !storage?.writeJson) throw new Error("周报研究存储不可用");

  async function run({ digest, prompt, outputDir, forceResearch = false, researchRunKey = "", context = {} }) {
    const paths = digestPaths(outputDir, storage);
    const stableRunKey = String(researchRunKey || "").trim();
    const inputRevision = createResearchInputRevision(digest, prompt, stableRunKey);
    const trace = createWeeklyFinancingResearchTraceService({ storage, filePath: paths.researchTrace, now });
    try {
      const restoredResearch = forceResearch ? null : await readRawResearch(storage, paths, inputRevision);
      const fileCheckpoint = forceResearch
        ? null
        : await storage.readJson(paths.researchCheckpoint, null);
      const jobCheckpoint = forceResearch ? null : context.checkpointData?.weeklyFinancingResearch;
      const storedCheckpoint = jobCheckpoint?.inputRevision === inputRevision
        ? jobCheckpoint
        : fileCheckpoint;
      const checkpointData = storedCheckpoint?.inputRevision === inputRevision
        ? { ...storedCheckpoint }
        : {};
      let pendingCheckpointSave = Promise.resolve();
      const saveCheckpoint = (patch = {}) => {
        const operation = pendingCheckpointSave.then(async () => {
          const snapshot = structuredClone({
            ...checkpointData,
            ...patch,
            inputRevision,
            researchRunKey: stableRunKey
          });
          await storage.writeJson(paths.researchCheckpoint, snapshot);
          if (typeof context.checkpoint === "function") {
            await context.checkpoint({ weeklyFinancingResearch: snapshot });
          }
          for (const key of Object.keys(checkpointData)) delete checkpointData[key];
          Object.assign(checkpointData, snapshot);
          return { ok: true };
        });
        pendingCheckpointSave = operation.then(() => undefined, () => undefined);
        return operation;
      };
      const result = await researchService.runWeeklyFinancingResearch({
        digest,
        prompt,
        signal: context.signal,
        restoredResearch,
        resume: storedCheckpoint?.inputRevision === inputRevision
          ? storedCheckpoint.openDeepResearch || null
          : null,
        checkpoint: saveCheckpoint,
        executionContext: {
          jobId: `weekly-financing-research:${inputRevision}`,
          signal: context.signal,
          checkpointData,
          checkpoint: saveCheckpoint
        },
        onHeartbeat: async (heartbeat) => {
          await trace.record("odr.heartbeat", heartbeat);
          await context.reportProgress?.({ monitor: heartbeat });
        },
        onStage: ({ stage, details }) => trace.record(stage, { inputRevision, researchRunKey: stableRunKey, ...details }),
        persistRawResearch: (raw) => persistRawResearch(storage, paths, inputRevision, stableRunKey, raw, now)
      });
      await storage.writeText(paths.researchReport, `${result.report}\n`);
      await storage.writeJson(paths.researchSources, result.sources || []);
      await storage.writeJson(paths.researchResult, compactResearchResult(result));
      return result;
    } catch (error) {
      const failed = resultFail(error, { status: "failed" });
      await storage.writeJson(paths.researchResult, failed);
      return failed;
    }
  }

  return { run };
}

async function readRawResearch(storage, paths, inputRevision) {
  const rawMeta = await storage.readJson(paths.researchRawResult, null);
  if (rawMeta?.inputRevision !== inputRevision) return null;
  const report = await storage.readText(paths.researchRawReport, "");
  if (!String(report || "").trim()) return null;
  return {
    report,
    sources: await storage.readJson(paths.researchRawSources, []),
    threadId: rawMeta.threadId || "",
    runId: rawMeta.runId || "",
    assistantId: rawMeta.assistantId || "",
    completion: rawMeta.completion || null
  };
}

async function persistRawResearch(storage, paths, inputRevision, researchRunKey, raw, now) {
  await storage.writeText(paths.researchRawReport, `${String(raw.report || "").trim()}\n`);
  await storage.writeJson(paths.researchRawSources, raw.sources || []);
  await storage.writeJson(paths.researchRawResult, {
    status: "completed",
    inputRevision,
    researchRunKey,
    threadId: raw.threadId || "",
    runId: raw.runId || "",
    assistantId: raw.assistantId || "",
    sourceCount: raw.sources?.length || 0,
    reportLength: String(raw.report || "").length,
    completion: raw.completion || null,
    completedAt: now()
  });
}

module.exports = { createWeeklyFinancingResearchRunner };
