"use strict";

const {
  createProspectusJobIdFromPayload,
  resolveProspectusJobPayload
} = require("../industry-prospectus/prospectus-job-identity-service.js");

function createIndustryProspectusRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  prospectusWorkflowService,
  jobPayloadService = null,
  enqueuePersistedJob,
  startBackgroundJob,
  runCancelableJob
} = {}) {
  jobPayloadService = jobPayloadService || prospectusWorkflowService?.jobPayloadService;
  async function handle(req, res, url) {
    if (req.method === "POST" && url.pathname === "/api/industry-prospectuses") {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      const fallbackJobId = payload.jobId || `job_prospectus_${Date.now().toString(36)}`;
      if (payload.background === true) {
        const prepared = await prepareBackgroundPayload(jobPayloadService, payload);
        if (!prepared.ok) return json(res, prepared);
        const jobId = createProspectusJobIdFromPayload(prepared.payload, fallbackJobId);
        const analysisPayload = resolveProspectusJobPayload(jobId, prepared.payload);
        if (typeof enqueuePersistedJob === "function") {
          return json(res, await enqueuePersistedJob(jobId, { type: "industry-prospectus-analysis", payload: analysisPayload }));
        }
        const run = (context, input = analysisPayload) => prospectusWorkflowService.createProspectusAnalysis(input, context);
        const backgroundRun = (context) => run(context, analysisPayload);
        if (typeof startBackgroundJob !== "function") return json(res, await backgroundRun({}));
        return json(res, startBackgroundJob(jobId, backgroundRun, { type: "industry-prospectus-analysis", payload: analysisPayload }));
      }
      const jobId = createProspectusJobIdFromPayload(payload, fallbackJobId);
      const analysisPayload = resolveProspectusJobPayload(jobId, payload);
      const run = (context, input = analysisPayload) => prospectusWorkflowService.createProspectusAnalysis(input, context);
      return json(res, typeof runCancelableJob === "function" ? await runCancelableJob(jobId, run) : await run({}));
    }

    const match = url.pathname.match(/^\/api\/industry-prospectuses\/([^/]+)$/);
    if (req.method === "GET" && match) {
      logApi(req.method, url.pathname);
      return json(res, await prospectusWorkflowService.readProspectus(decodeURIComponent(match[1])));
    }

    const retryMatch = url.pathname.match(/^\/api\/industry-prospectuses\/([^/]+)\/retry$/);
    if (req.method === "POST" && retryMatch) {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      const prospectusId = decodeURIComponent(retryMatch[1]);
      const jobId = payload.jobId || `job_prospectus_retry_${Date.now().toString(36)}`;
      const retryPayload = { ...payload, prospectusId };
      const run = (context, input = payload) => prospectusWorkflowService.retryProspectusAnalysis(prospectusId, input, context);
      if (payload.background === true) {
        const prepared = await prepareBackgroundPayload(jobPayloadService, retryPayload);
        if (!prepared.ok) return json(res, prepared);
        if (typeof enqueuePersistedJob === "function") {
          return json(res, await enqueuePersistedJob(jobId, { type: "industry-prospectus-analysis", payload: prepared.payload }));
        }
        const backgroundRun = (context) => run(context, prepared.payload);
        if (typeof startBackgroundJob !== "function") return json(res, await backgroundRun({}));
        return json(res, startBackgroundJob(jobId, backgroundRun, { type: "industry-prospectus-analysis", payload: prepared.payload }));
      }
      return json(res, typeof runCancelableJob === "function" ? await runCancelableJob(jobId, run) : await run({}));
    }
    return false;
  }

  return { handle };
}

function createIndustryProspectusRouteGroup(context = {}) {
  const {
    json,
    logApi,
    readBodyJson,
    prospectusWorkflowService,
    jobPayloadService,
    enqueuePersistedJob,
    startBackgroundJob,
    runCancelableJob
  } = context;
  return createIndustryProspectusRoutes({
    json,
    logApi,
    readBodyJson,
    prospectusWorkflowService,
    jobPayloadService,
    enqueuePersistedJob,
    startBackgroundJob,
    runCancelableJob
  });
}

async function prepareBackgroundPayload(service, payload) {
  if (typeof service?.prepare !== "function") return { ok: true, payload };
  return service.prepare(payload);
}

module.exports = { createIndustryProspectusRoutes, createIndustryProspectusRouteGroup };
