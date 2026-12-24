const { createAuditRecorder } = require("../shared/service-decorators.js");

function createUsSearchDebugRecorder({
  appendAuditEvent = async () => {},
  enabled = false,
  subject = "",
  queryCount = 0,
  baseUrls = [],
  now = () => Date.now()
} = {}) {
  const active = Boolean(enabled);
  const startedAt = now();
  const attempts = [];
  const audit = createAuditRecorder(appendAuditEvent);

  function recordAttempt(detail = {}) {
    if (!active) return;
    attempts.push({
      key: detail.key || "",
      query: detail.query || "",
      baseUrl: detail.baseUrl || "",
      searchUrl: detail.searchUrl || "",
      searchPages: Math.max(1, readCount(detail.searchPages)),
      rawResultUrls: readCount(detail.rawResultUrls),
      usefulResultUrls: readCount(detail.usefulResultUrls),
      noiseFilteredUrls: readCount(detail.noiseFilteredUrls),
      acceptedWebUrls: readCount(detail.acceptedWebUrls),
      acceptedNewsUrls: readCount(detail.acceptedNewsUrls),
      found: Boolean(detail.found),
      durationMs: readCount(detail.durationMs),
      error: detail.error ? String(detail.error).slice(0, 240) : ""
    });
  }

  async function flush(detail = {}) {
    if (!active) return;
    await audit.record("crawler.us_company_radar.search_debug", {
      actor: "US radar search debug",
      subject,
      queryCount,
      baseUrls,
      selectedUrls: readCount(detail.selectedUrls),
      failures: Array.isArray(detail.failures) ? detail.failures.slice(0, 8) : [],
      durationMs: Math.max(0, now() - startedAt),
      attempts: attempts.slice(0, 40)
    });
  }

  return { enabled: active, recordAttempt, flush };
}

function shouldDebugUsSearch(config = {}, context = {}) {
  return isEnabled(context.debugSearch)
    || isEnabled(context.usCompanyRadarSearchDebug)
    || isEnabled(config.debugSearch)
    || isEnabled(config.searchDebug);
}

function isEnabled(value) {
  return ["1", "true", "yes", "on"].includes(String(value || "").trim().toLowerCase());
}

function readCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

module.exports = {
  createUsSearchDebugRecorder,
  shouldDebugUsSearch
};
