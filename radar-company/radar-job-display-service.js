function createRadarJobDisplayService({ jobStore = null } = {}) {
  async function hydrateCandidateJobs(candidates = []) {
    const list = Array.isArray(candidates) ? candidates : [];
    const ids = Array.from(new Set(list
      .map((candidate) => String(candidate?.autoIngestJobId || "").trim())
      .filter(Boolean)));
    if (!ids.length) return list;
    const jobsById = await readJobsById(ids);
    if (!jobsById.size) return list;
    return list.map((candidate) => {
      const jobId = String(candidate?.autoIngestJobId || "").trim();
      const job = jobId ? jobsById.get(jobId) : null;
      if (!job) return candidate;
      return { ...candidate, autoIngestJob: compactJobForDisplay(job) };
    });
  }

  async function readJobsById(ids = []) {
    const wanted = new Set(ids.map((id) => String(id || "").trim()).filter(Boolean));
    const jobsById = new Map();
    if (!wanted.size) return jobsById;
    if (jobStore?.findJob) {
      await Promise.all(Array.from(wanted).map(async (id) => {
        const job = await jobStore.findJob(id).catch(() => null);
        if (job?.id) jobsById.set(job.id, job);
      }));
      return jobsById;
    }
    if (jobStore?.readJobs) {
      const jobs = await jobStore.readJobs().catch(() => []);
      for (const job of Array.isArray(jobs) ? jobs : []) {
        const id = String(job?.id || "").trim();
        if (wanted.has(id)) jobsById.set(id, job);
      }
    }
    return jobsById;
  }

  async function listRadarIngestJobs(options = {}) {
    const limit = normalizeLimit(options.limit, 12, 50);
    if (jobStore?.readIngestJobSummaries) {
      const jobs = await jobStore.readIngestJobSummaries({ radarOnly: true, limit }).catch(() => []);
      return compactJobList(jobs, limit);
    }
    if (jobStore?.readJobs) {
      const jobs = await jobStore.readJobs().catch(() => []);
      return compactJobList((Array.isArray(jobs) ? jobs : []).filter(isRadarIngestJob), limit);
    }
    return [];
  }

  return { hydrateCandidateJobs, listRadarIngestJobs };
}

function compactJobForDisplay(job = {}) {
  const payload = job.payload || {};
  const progress = job.progress || job.lastProgress || {};
  const result = job.result || {};
  const displayMode = isCompanyIngestJob(job) ? "company-ingest" : "simple";
  return {
    id: job.id || job.jobId || "",
    jobId: job.jobId || job.id || "",
    type: job.type || "",
    displayMode,
    status: job.status || "",
    payload: {
      entryType: payload.entryType || "",
      companyName: payload.companyName || payload.entryName || "",
      channel: payload.channel || "",
      uploader: payload.uploader || ""
    },
    progress: {
      stage: progress.stage || "",
      status: progress.status || "",
      message: progress.message || "",
      detail: progress.detail || "",
      updatedAt: progress.updatedAt || ""
    },
    result: {
      ok: result.ok,
      autoApproved: result.autoApproved === true,
      entryId: result.entryId || "",
      draftId: result.draftId || "",
      entryTitle: result.entryTitle || "",
      companyName: result.companyName || "",
      updatedExisting: Boolean(result.updatedExisting)
    },
    error: job.error || "",
    startedAt: job.startedAt || "",
    updatedAt: job.updatedAt || "",
    completedAt: job.completedAt || ""
  };
}

function isCompanyIngestJob(job = {}) {
  const payload = job.payload || {};
  if (String(job.type || "") !== "ingest-materials") return false;
  const entryType = String(payload.entryType || "").trim();
  if (entryType && entryType !== "公司") return false;
  return Boolean(payload.companyName || payload.entryName || payload.title);
}

function isRadarIngestJob(job = {}) {
  const payload = job.payload || {};
  return String(job.type || "") === "ingest-materials" && (
    payload.uploader === "融资雷达后台"
    || payload.channel === "融资雷达"
    || String(job.id || job.jobId || "").startsWith("job_financing_radar_")
  );
}

function compactJobList(jobs = [], limit = 12) {
  return (Array.isArray(jobs) ? jobs : [])
    .filter(Boolean)
    .sort(compareJobsByRecentActivity)
    .slice(0, limit)
    .map(compactJobForDisplay);
}

function compareJobsByRecentActivity(left = {}, right = {}) {
  return Date.parse(right.completedAt || right.updatedAt || right.startedAt || "") -
    Date.parse(left.completedAt || left.updatedAt || left.startedAt || "");
}

function normalizeLimit(value, fallback, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.max(1, Math.min(max, Math.floor(number)));
}

module.exports = {
  compactJobForDisplay,
  createRadarJobDisplayService,
  isCompanyIngestJob,
  isRadarIngestJob
};
