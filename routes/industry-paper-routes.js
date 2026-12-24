"use strict";

const { resolvePaperJobPayload } = require("../industry-paper/paper-job-identity-service.js");
const { Result } = require("../shared/result.js");

function createIndustryPaperRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  paperWorkflowService,
  jobPayloadService = null,
  enqueuePersistedJob,
  startBackgroundJob,
  runCancelableJob
} = {}) {
  jobPayloadService = jobPayloadService || paperWorkflowService?.jobPayloadService;
  async function handle(req, res, url) {
    if (req.method === "POST" && url.pathname === "/api/industry-papers") {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      if (!(await isAnalysisReady(paperWorkflowService))) {
        return json(res, Result.fail("论文解读生成服务不可用，请稍后重试", { retryable: true }));
      }
      const jobId = payload.jobId || `job_paper_${Date.now().toString(36)}`;
      const analysisPayload = resolvePaperJobPayload(jobId, payload);
      const run = (context, input = analysisPayload) => paperWorkflowService.createPaperAnalysis(input, context);
      if (payload.background === true) {
        const prepared = await prepareBackgroundPayload(jobPayloadService, analysisPayload);
        if (!prepared.ok) return json(res, prepared);
        if (typeof enqueuePersistedJob === "function") {
          return json(res, await enqueuePersistedJob(jobId, { type: "industry-paper-analysis", payload: prepared.payload }));
        }
        const backgroundRun = (context) => run(context, prepared.payload);
        if (typeof startBackgroundJob !== "function") return json(res, await backgroundRun({}));
        return json(res, startBackgroundJob(jobId, backgroundRun, { type: "industry-paper-analysis", payload: prepared.payload }));
      }
      return json(res, typeof runCancelableJob === "function" ? await runCancelableJob(jobId, run) : await run({}));
    }

    const paperMatch = url.pathname.match(/^\/api\/industry-papers\/([^/]+)$/);
    if (req.method === "GET" && paperMatch) {
      logApi(req.method, url.pathname);
      return json(res, await paperWorkflowService.readPaper(decodeURIComponent(paperMatch[1])));
    }

    const retryMatch = url.pathname.match(/^\/api\/industry-papers\/([^/]+)\/retry$/);
    if (req.method === "POST" && retryMatch) {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      if (!(await isAnalysisReady(paperWorkflowService))) {
        return json(res, Result.fail("论文解读生成服务不可用，请稍后重试", { retryable: true }));
      }
      const paperId = decodeURIComponent(retryMatch[1]);
      const jobId = payload.jobId || `job_paper_retry_${Date.now().toString(36)}`;
      const run = (context, input = payload) => paperWorkflowService.retryPaperAnalysis(paperId, input, context);
      if (payload.background === true) {
        const retryPayload = resolvePaperJobPayload(jobId, { ...payload, paperId });
        const prepared = await prepareBackgroundPayload(jobPayloadService, retryPayload);
        if (!prepared.ok) return json(res, prepared);
        if (typeof enqueuePersistedJob === "function") {
          return json(res, await enqueuePersistedJob(jobId, { type: "industry-paper-analysis", payload: prepared.payload }));
        }
        const backgroundRun = (context) => run(context, prepared.payload);
        if (typeof startBackgroundJob !== "function") return json(res, await backgroundRun({}));
        return json(res, startBackgroundJob(jobId, backgroundRun, { type: "industry-paper-analysis", payload: prepared.payload }));
      }
      return json(res, typeof runCancelableJob === "function" ? await runCancelableJob(jobId, run) : await run({}));
    }

    return false;
  }

  return { handle };
}

async function isAnalysisReady(service) {
  return typeof service?.isAnalysisReady !== "function" || await service.isAnalysisReady();
}

async function prepareBackgroundPayload(service, payload) {
  if (typeof service?.prepare !== "function") return { ok: true, payload };
  return service.prepare(payload);
}

module.exports = { createIndustryPaperRoutes };
