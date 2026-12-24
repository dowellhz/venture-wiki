(function () {
  function getTypeActiveJobStatuses(type, jobs = []) {
    const targetType = String(type || "").trim();
    if (!targetType) return [];
    return dedupeStatuses((Array.isArray(jobs) ? jobs : []).filter((item) => {
      const payload = item?.payload || {};
      return ["queued", "running"].includes(String(item?.status || ""))
        && isDirectoryJobType(targetType, item?.type)
        && matchesDirectoryType(targetType, payload, item);
    }).map(mapJobStatus));
  }

  function getTypeActiveJobStatus(type, jobs = []) {
    return getTypeActiveJobStatuses(type, jobs)[0] || null;
  }

  function collectUsCompanyActiveJobStatuses(candidates = []) {
    return dedupeStatuses((Array.isArray(candidates) ? candidates : [])
      .filter((item) => ["queued", "running"].includes(String(item?.ingestStatus || "")))
      .map((item) => ({
        jobId: item.ingestJobId || item.jobId || item.id || "",
        status: item.ingestStatus || "",
        entryName: String(item.nameEn || item.companyName || item.displayName || item.title || "").trim(),
        message: item.ingestStatus === "queued" ? "等待入库任务执行" : "正在生成公司条目",
        stage: item.ingestStatus === "queued" ? "queued" : "ingest",
        updatedAt: item.updatedAt || ""
      })));
  }

  function matchesDirectoryType(targetType, payload = {}, job = {}) {
    const jobType = String(job.type || "").trim();
    if (targetType === "行业" && ["industry-paper-analysis", "industry-prospectus-analysis"].includes(jobType)) return true;
    const entryType = String(payload.entryType || "").trim();
    if (targetType === "速递") {
      return entryType === "公司" && isFinancingRadarJob(payload, job);
    }
    return entryType === targetType;
  }

  function isDirectoryJobType(targetType, jobType) {
    const normalized = String(jobType || "").trim();
    if (normalized === "ingest-materials") return true;
    return targetType === "行业" && ["industry-paper-analysis", "industry-prospectus-analysis"].includes(normalized);
  }

  function isFinancingRadarJob(payload = {}, job = {}) {
    return payload.uploader === "融资雷达后台"
      || payload.channel === "融资雷达"
      || String(payload.source || "").includes("融资")
      || String(job.jobId || job.id || "").startsWith("job_financing_radar_");
  }

  function mapJobStatus(job = {}) {
    const payload = job.payload || {};
    const progress = job.progress || job.lastProgress || {};
    return {
      jobId: job.jobId || job.id || "",
      jobType: job.type || "",
      status: job.status || "",
      entryName: payload.entryName || payload.companyName || payload.title || payload.filename || "",
      message: progress.message || (job.status === "queued" ? "排队中" : "正在分析"),
      stage: progress.stage || "",
      companyResearchGroup: progress.companyResearchGroup || "",
      companyResearchGroupLabel: progress.companyResearchGroupLabel || "",
      companyResearchGroupStatus: progress.companyResearchGroupStatus || "",
      companyResearchGroupSummary: progress.companyResearchGroupSummary || "",
      updatedAt: progress.updatedAt || job.startedAt || ""
    };
  }

  function dedupeStatuses(statuses = []) {
    const byName = new Map();
    for (const status of statuses) {
      const key = normalizeStatusName(status.entryName) || `job:${status.jobId}`;
      const previous = byName.get(key);
      if (!previous || statusPriority(status) > statusPriority(previous)) byName.set(key, status);
    }
    return Array.from(byName.values()).sort(compareStatuses);
  }

  function normalizeStatusName(value = "") {
    return String(value || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase();
  }

  function statusPriority(status = {}) {
    return status.status === "running" ? 2 : status.status === "queued" ? 1 : 0;
  }

  function compareStatuses(left = {}, right = {}) {
    const priority = statusPriority(right) - statusPriority(left);
    if (priority) return priority;
    return String(left.entryName || "").localeCompare(String(right.entryName || ""), "zh-Hans-CN");
  }

  const api = {
    collectUsCompanyActiveJobStatuses,
    getTypeActiveJobStatus,
    getTypeActiveJobStatuses
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.WikiDirectoryJobStatus = api;
})();
