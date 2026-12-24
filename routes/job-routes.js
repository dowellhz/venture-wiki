function createJobRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  readPersonStatusEntries,
  cancelJob,
  getJobStatus,
  cleanupPersistedJobs,
  executeWorkflowCommand = null,
  readWorkflowJobStatus = null,
  hydrateJobStatusNames = async (status) => status
} = {}) {
  async function handle(req, res, url) {
    if (req.method === "POST" && url.pathname === "/api/jobs/cancel") {
      logApi(req.method, url.pathname);
      const message = await readBodyJson(req);
      return json(res, executeWorkflowCommand
        ? await executeWorkflowCommand("workflow.job.cancel", message)
        : await cancelJob(message));
    }
    if (req.method === "GET" && url.pathname === "/api/jobs/status") {
      logApi(req.method, url.pathname);
      const message = { jobId: url.searchParams.get("jobId") };
      const status = readWorkflowJobStatus
        ? await readWorkflowJobStatus(message)
        : await getJobStatus(message);
      return json(res, await hydrateJobStatusNames(status, readPersonStatusEntries));
    }
    if (req.method === "POST" && url.pathname === "/api/jobs/cleanup") {
      logApi(req.method, url.pathname);
      const message = await readBodyJson(req);
      if (executeWorkflowCommand) {
        const result = await executeWorkflowCommand("workflow.job.cleanup", message);
        return json(res, result, result?.unavailable ? 503 : undefined);
      }
      if (typeof cleanupPersistedJobs !== "function") return json(res, { ok: false, error: "任务清理未启用" }, 503);
      return json(res, await cleanupPersistedJobs(message));
    }
    return false;
  }

  return { handle };
}

module.exports = { createJobRoutes };
