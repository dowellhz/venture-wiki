"use strict";

const { Result } = require("../shared/result.js");

const {
  describeError,
  collectActiveRadarIngestJobs,
  isRadarIngestJob
} = require("./auto-ingest-utils.js");
const { createLocalRadarIngestJobStateStore } = require("../storage/local/radar-ingest-job-state-store.js");

function createRadarIngestJobStore(deps = {}) {
  const postgresWikiStore = deps.postgresWikiStore;
  const stateStore = deps.stateStore;
  const localJobStateStore = deps.localJobStateStore || (stateStore ? createLocalRadarIngestJobStateStore({ stateStore }) : null);
  const jobResultStore = deps.jobResultStore;

  async function readIngestJobSummaries(options = {}) {
    if (postgresWikiStore?.isEnabled?.()) {
      return requirePostgresMethod("readIngestJobSummaries")(options);
    }
    const jobs = await readIngestJobs({ hydrateResults: false });
    return jobs
      .filter((job) => {
        if (job?.type !== "ingest-materials") return false;
        if (Array.isArray(options.statuses) && options.statuses.length && !options.statuses.includes(String(job.status || ""))) return false;
        if (Array.isArray(options.ids) && options.ids.length && !options.ids.includes(String(job.id || ""))) return false;
        if (options.radarOnly && !isRadarIngestJob(job)) return false;
        if (options.manualOnly && isRadarIngestJob(job)) return false;
        return true;
      })
      .slice(0, Math.max(1, Number(options.limit || 200)));
  }

  async function readIngestJob(jobId, options = {}) {
    const idValue = String(jobId || "").trim();
    if (!idValue) return null;
    let job = null;
    if (postgresWikiStore?.isEnabled?.()) {
      job = await requirePostgresMethod("findJob")(idValue);
    } else {
      job = (await readIngestJobs({ hydrateResults: false })).find((item) => String(item?.id || "") === idValue) || null;
    }
    if (!job) return null;
    return options.hydrateResult ? hydrateStoredJobResult(job) : job;
  }

  async function readIngestJobs(options = {}) {
    const hydrateResults = options.hydrateResults !== false;
    let jobs = [];
    if (postgresWikiStore?.isEnabled?.()) {
      jobs = await requirePostgresMethod("readIngestJobSummaries")({ limit: options.limit || 500 });
    } else {
      jobs = await localJobStateStore.readJobs();
    }
    if (!hydrateResults) return jobs || [];
    return Promise.all((jobs || []).map(hydrateStoredJobResult));
  }

  async function cancelIngestJobs(cancelledIds, message, options = {}) {
    const ids = Array.from(cancelledIds || []).map((item) => String(item || "").trim()).filter(Boolean);
    if (!ids.length) return Result.ok({ changed: 0, cancelledIds: [] });
    if (postgresWikiStore?.isEnabled?.() && typeof postgresWikiStore.cancelJobsByIds === "function") {
      return postgresWikiStore.cancelJobsByIds(ids, { message, ...options });
    }
    return Result.fail("当前存储不支持原子取消雷达任务；保留任务与候选，请使用具备事务取消能力的存储", {
      code: "RADAR_ATOMIC_CANCELLATION_UNAVAILABLE", retryable: false, changed: 0, cancelledIds: []
    });
  }

  async function readActiveRadarIngestJobs() {
    return collectActiveRadarIngestJobs(await readIngestJobSummaries({
      radarOnly: true,
      statuses: ["queued", "running"],
      limit: 100
    }));
  }

  async function hydrateStoredJobResult(job = {}) {
    const resultRef = job?.result?.resultRef;
    if (!resultRef || !jobResultStore?.readResult) return job;
    try {
      return { ...job, result: await jobResultStore.readResult(resultRef) };
    } catch (error) {
      return {
        ...job,
        result: { ...(job.result || {}), ok: false, error: `任务结果文件读取失败：${describeError(error)}` }
      };
    }
  }

  function requirePostgresMethod(name) {
    if (typeof postgresWikiStore?.[name] !== "function") throw Object.assign(
      new Error(`Postgres 雷达任务缺少权威存储接口 ${name}，禁止回退到旧快照或有限列表`),
      { code: "RADAR_STORAGE_CAPABILITY_UNAVAILABLE", capability: name }
    );
    return postgresWikiStore[name].bind(postgresWikiStore);
  }

  return {
    cancelIngestJobs,
    hydrateStoredJobResult,
    readActiveRadarIngestJobs,
    readIngestJob,
    readIngestJobs,
    readIngestJobSummaries
  };
}

module.exports = {
  createRadarIngestJobStore
};
