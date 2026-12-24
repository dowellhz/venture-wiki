function createCrawlerSearchStatusService() {
  const startupSiteSearchStatuses = new Map();

  function reportCrawlProgress(context = {}, message, detail) {
    context.reportProgress?.({
      stage: "public-enrichment",
      stageIndex: 1,
      message,
      detail: String(detail || "").slice(0, 500)
    });
  }

  function recordStartupSiteSearchStatus(site, status = {}) {
    if (!site?.id) return;
    startupSiteSearchStatuses.set(site.id, {
      siteId: site.id,
      siteName: site.name || site.id,
      statusCode: Number(status.statusCode || 0),
      ok: Boolean(status.ok),
      elapsedMs: Number(status.elapsedMs || 0),
      resultCount: Number(status.resultCount || 0),
      reason: String(status.reason || "").slice(0, 200),
      url: String(status.url || "").slice(0, 500),
      checkedAt: new Date().toISOString()
    });
  }

  function getStartupSiteSearchStatuses() {
    return Object.fromEntries(startupSiteSearchStatuses.entries());
  }

  return {
    formatSearchFailureReason,
    formatSearchStatusDetail,
    getStartupSiteSearchStatuses,
    recordStartupSiteSearchStatus,
    reportCrawlProgress
  };
}

function formatSearchStatusDetail({ url, statusCode = 0, elapsedMs = 0, resultCount = null, reason = "" }) {
  return [
    statusCode ? `HTTP ${statusCode}` : "HTTP 未返回",
    `${elapsedMs}ms`,
    resultCount === null ? "" : `结果：${resultCount}`,
    reason ? `原因：${reason}` : "",
    url
  ].filter(Boolean).join("；");
}

function formatSearchFailureReason({ statusCode = 0, reason = "", elapsedMs = 0 }) {
  return [
    statusCode ? `HTTP ${statusCode}` : "",
    elapsedMs ? `${elapsedMs}ms` : "",
    reason
  ].filter(Boolean).join("；") || "未知错误";
}

module.exports = { createCrawlerSearchStatusService };
