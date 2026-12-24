const { normalizeIngestJobPayload } = require("../ingest/ingest-job-protocol.js");

function createIngestRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  ingestService,
  recordEntryVersionFromState,
  checkRadarQueueAdmission = async () => ({ ok: true }),
  enqueuePersistedJob,
  startBackgroundJob,
  runCancelableJob
} = {}) {
  async function handle(req, res, url) {
    if (req.method === "POST" && url.pathname === "/api/ingest-materials") {
      logApi(req.method, url.pathname);
      const payload = normalizeIngestJobPayload(await readBodyJson(req));
      if (!payload.versionSource) payload.versionSource = "ingest";
      const runIngest = async (context) => {
        const result = await ingestService.ingestMaterials(payload, context);
        if (result?.ok && result.entryId && !result.publicationVersion?.ok) {
          await recordEntryVersionFromState(result.entryId, {
            actor: payload.uploader || payload.actor || "入库生成",
            reason: result.updatedExisting ? "入库更新条目" : "入库发布初版",
            source: "ingest"
          });
        }
        return result;
      };
      if (payload.background === true) {
        const radarAdmission = await checkRadarQueueAdmission(payload);
        if (radarAdmission.deferred) return json(res, radarAdmission);
        if (typeof enqueuePersistedJob === "function") {
          return json(res, await enqueuePersistedJob(payload.jobId, {
            type: "ingest-materials",
            payload
          }));
        }
        return json(res, startBackgroundJob(payload.jobId, runIngest, {
          type: "ingest-materials",
          payload
        }));
      }
      return json(res, await runCancelableJob(payload.jobId, runIngest));
    }
    if (req.method === "POST" && url.pathname === "/api/company-research") {
      logApi(req.method, url.pathname);
      return json(res, await ingestService.researchCompany(await readBodyJson(req)));
    }
    return false;
  }

  return { handle };
}

module.exports = { createIngestRoutes };
