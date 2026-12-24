(function initWikiUsCompanyRadarConfigForm(global) {
  function readUsCompanyRadarConfigForm({ readInputValue = defaultReadInputValue } = {}) {
    return {
      startupSiteSearchEnabled: "0",
      enabled: readInputValue("#usRadarEnabledInput"),
      intervalHours: readInputValue("#usRadarIntervalHoursInput"),
      lookbackDays: readInputValue("#usRadarLookbackDaysInput"),
      maxCandidates: readInputValue("#usRadarMaxCandidatesInput"),
      autoEnrichEnabled: readInputValue("#usRadarAutoEnrichInput"),
      maxEnrichments: readInputValue("#usRadarMaxEnrichmentsInput"),
      maxEnrichmentAttempts: readInputValue("#usRadarMaxEnrichmentAttemptsInput"),
      maxPublishAttempts: readInputValue("#usRadarMaxPublishAttemptsInput"),
      publishRetryDelaySeconds: readInputValue("#usRadarPublishRetryDelayInput"),
      enrichmentTimeoutSeconds: readInputValue("#usRadarEnrichmentTimeoutInput"),
      searchTimeoutSeconds: readInputValue("#usRadarSearchTimeoutInput"),
      directBingBaseUrl: readInputValue("#usRadarDirectBingBaseUrlInput"),
      autoLinkEnabled: "0",
      autoPublishEnabled: readInputValue("#usRadarAutoPublishInput"),
      autoPublishMinConfidence: readInputValue("#usRadarAutoPublishConfidenceInput"),
      autoLinkMinConfidence: "0.90",
      minSources: readInputValue("#usRadarMinSourcesInput"),
      minStrongSources: readInputValue("#usRadarMinStrongSourcesInput"),
      requireWebsite: "0",
      requireUsLocation: "0",
      lowConfidenceRetentionDays: readInputValue("#usRadarLowConfidenceRetentionInput"),
      autoArchiveInsufficientEvidenceEnabled: readInputValue("#usRadarAutoArchiveInsufficientEvidenceInput")
    };
  }

  function defaultReadInputValue(selector) {
    const element = global.document?.querySelector?.(selector);
    if (!element) return "";
    if (element.type === "checkbox") return Boolean(element.checked);
    return element.value;
  }

  const api = {
    defaultReadInputValue,
    readUsCompanyRadarConfigForm
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyRadarConfigForm = api;
})(typeof window !== "undefined" ? window : globalThis);
