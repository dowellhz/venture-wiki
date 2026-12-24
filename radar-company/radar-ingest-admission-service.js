const { createAuditRecorder } = require("../shared/service-decorators.js");
const { collectCapacityOccupyingRadarIngestJobs } = require("./auto-ingest-utils.js");

function createRadarIngestAdmissionService({
  readRuntimeEnv = () => "",
  postgresWikiStore,
  readRadarIngestJobs = async () => [],
  appendAuditEvent = async () => {}
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function checkAdmission(payload = {}) {
    if (!isRadarIngestPayload(payload)) return { ok: true };
    const maxActive = readPositiveInt(readRuntimeEnv("FINANCING_RADAR_AUTO_INGEST_MAX_ACTIVE_JOBS"), 1);
    const jobs = await readPersistedJobs();
    const activeRadarJobs = collectCapacityOccupyingRadarIngestJobs(jobs);
    if (activeRadarJobs.length < maxActive) return { ok: true };
    const reason = `融资雷达入库队列已满：${activeRadarJobs.length}/${maxActive}`;
    await audit.record("financing.radar.ingest.deferred", {
      actor: payload.uploader || "融资雷达后台",
      companyName: payload.companyName || payload.entryName || "",
      jobId: payload.jobId || "",
      reason
    }).catch(() => {});
    return {
      ok: true,
      accepted: false,
      deferred: true,
      status: "deferred",
      jobId: payload.jobId || "",
      reason
    };
  }

  async function readPersistedJobs() {
    if (postgresWikiStore?.isEnabled?.()) {
      if (typeof postgresWikiStore.readIngestJobSummaries !== "function") {
        const error = new Error("Postgres radar admission requires readIngestJobSummaries");
        error.code = "RADAR_ADMISSION_STORE_UNAVAILABLE";
        error.retryable = true;
        throw error;
      }
      return postgresWikiStore.readIngestJobSummaries({
        radarOnly: true,
        statuses: ["queued", "running"],
        limit: 100
      });
    }
    return readRadarIngestJobs().catch(() => []);
  }

  return { checkAdmission };
}

function isRadarIngestPayload(payload = {}) {
  return payload.uploader === "融资雷达后台"
    || payload.channel === "融资雷达"
    || String(payload.jobId || "").startsWith("job_financing_radar_");
}

function readPositiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

module.exports = { createRadarIngestAdmissionService };
