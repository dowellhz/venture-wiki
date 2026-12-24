(function initWikiAppJobSummaryController(global) {
  function create(deps = {}) {
    const {
      apiBase = "",
      apiClient = null,
      getUiState = () => ({}),
      setUiState = () => {},
      nowIso = () => new Date().toISOString(),
      getCurrentView = () => "",
      getWikiDirectoryType = () => "",
      getSelectedEntryId = () => "",
      getAuthenticated = () => false,
      isDocumentHidden = () => false,
      renderWikiRoute = () => {},
      hydrateUsCompanyRadarStatus = null,
      setTimeoutRef = global.setTimeout?.bind(global) || ((run) => run())
    } = deps;
    let pollingStarted = false;

    async function hydrateJobSummary(options = {}) {
      if (!apiBase || !apiClient) return null;
      try {
        const payload = await apiClient.requestJson("/api/jobs/status");
        const currentUi = getUiState();
        const previous = currentUi.jobSummary || null;
        const nextKey = buildJobSummaryKey(payload);
        const previousKey = buildJobSummaryKey(previous);
        setUiState({
          ...currentUi,
          jobSummary: payload,
          jobSummaryUpdatedAt: nowIso()
        });
        const type = getWikiDirectoryType();
        const directoryJobChanged = buildDirectoryJobSummaryKey(payload, type) !== buildDirectoryJobSummaryKey(previous, type);
        if (options.renderOnChange !== false && nextKey !== previousKey && getCurrentView() === "wiki" && type && !getSelectedEntryId() && directoryJobChanged) {
          renderWikiRoute();
        }
        return payload;
      } catch {
        return null;
      }
    }

    function startAuthenticatedServices() {
      startJobSummaryPolling();
    }

    function startJobSummaryPolling() {
      if (!apiBase || !apiClient) return;
      if (pollingStarted) return;
      pollingStarted = true;
      let idlePolls = 0;
      let lastSummaryKey = "";
      const poll = async () => {
        if (!getAuthenticated()) {
          pollingStarted = false;
          return;
        }
        if (isDocumentHidden()) {
          setTimeoutRef(poll, 60000);
          return;
        }
        const summary = await hydrateJobSummary({ renderOnChange: true });
        const usCompanyState = getCurrentView() === "us" && typeof hydrateUsCompanyRadarStatus === "function"
          ? await hydrateUsCompanyRadarStatus({ activityOnly: true })
          : null;
        const usCompanyCandidates = usCompanyState?.directoryActivity || usCompanyState?.status?.candidates || usCompanyState?.candidates || [];
        const hasActiveUsCompanyJobs = Array.isArray(usCompanyCandidates)
          && usCompanyCandidates.some((item) => ["queued", "running"].includes(String(item?.ingestStatus || "")));
        const hasActiveJobs = (Array.isArray(summary?.activeJobs) && summary.activeJobs.length > 0)
          || hasActiveUsCompanyJobs;
        const summaryKey = buildJobSummaryKey(summary);
        const changed = summaryKey !== lastSummaryKey;
        lastSummaryKey = summaryKey;
        idlePolls = hasActiveJobs || changed ? 0 : Math.min(idlePolls + 1, 6);
        const viewingDirectory = getCurrentView() === "wiki" && Boolean(getWikiDirectoryType());
        const intervalMs = hasActiveJobs
          ? 8000
          : viewingDirectory
            ? Math.min(15000 + idlePolls * 5000, 45000)
            : Math.min(30000 + idlePolls * 10000, 90000);
        setTimeoutRef(poll, intervalMs);
      };
      poll();
    }

    function isPollingStarted() {
      return pollingStarted;
    }

    return { hydrateJobSummary, startAuthenticatedServices, startJobSummaryPolling, isPollingStarted };
  }

  function buildDirectoryJobSummaryKey(summary = {}, type = "") {
    const targetType = String(type || "").trim();
    if (!targetType) return "";
    const activeJobs = Array.isArray(summary?.activeJobs) ? summary.activeJobs : [];
    return activeJobs
      .filter((job) => {
        const payload = job?.payload || {};
        return String(payload.entryType || "").trim() === targetType;
      })
      .map((job) => {
        const progress = job?.progress || job?.lastProgress || {};
        const payload = job?.payload || {};
        return [
          job?.jobId || job?.id || "",
          job?.status || "",
          job?.type || "",
          payload.entryName || payload.companyName || "",
          progress.stage || "",
          progress.message || ""
        ].join(":");
      }).join("|");
  }

  function buildJobSummaryKey(summary = {}) {
    const activeJobs = Array.isArray(summary?.activeJobs) ? summary.activeJobs : [];
    return activeJobs.map((job) => {
      const progress = job?.progress || job?.lastProgress || {};
      const payload = job?.payload || {};
      return [
        job?.jobId || job?.id || "",
        job?.status || "",
        job?.type || "",
        payload.entryType || "",
        payload.entryName || payload.companyName || "",
        progress.stage || "",
        progress.message || ""
      ].join(":");
    }).join("|");
  }

  const api = { create, buildDirectoryJobSummaryKey, buildJobSummaryKey };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppJobSummaryController = api;
})(typeof window !== "undefined" ? window : globalThis);
