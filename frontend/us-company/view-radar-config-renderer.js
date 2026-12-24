(function initWikiUsCompanyViewRadarConfigRenderer(global) {
  const shared = global.WikiUsCompanyViewShared || (typeof require !== "undefined" ? require("./view-shared.js") : {});
  const { renderOption } = shared;

  function renderConfigForm(config, escapeHtml) {
    return `
      <div class="runtime-config-form radar-config-form">
        <label>计划扫描
          <select id="usRadarEnabledInput">${options("启用", "禁用", config.enabled, escapeHtml)}</select>
        </label>
        ${numberInput("运行周期（小时）", "usRadarIntervalHoursInput", 1, 168, config.intervalHours || "12", escapeHtml)}
        ${numberInput("回看天数", "usRadarLookbackDaysInput", 1, 90, config.lookbackDays || "14", escapeHtml)}
        ${numberInput("最多候选", "usRadarMaxCandidatesInput", 10, 300, config.maxCandidates || "80", escapeHtml)}
        <label>自动抓取整理
          <select id="usRadarAutoEnrichInput">${options("启用", "禁用", config.autoEnrichEnabled, escapeHtml)}</select>
        </label>
        ${numberInput("单次处理上限", "usRadarMaxEnrichmentsInput", 1, 10, config.maxEnrichments || "3", escapeHtml)}
        <label>自动生成新公司
          <select id="usRadarAutoPublishInput">${options("启用", "禁用", config.autoPublishEnabled, escapeHtml)}</select>
        </label>
        <label>发布置信度
          <input id="usRadarAutoPublishConfidenceInput" type="number" min="0.82" max="1" step="0.01" value="${escapeHtml(config.autoPublishMinConfidence || "0.86")}" autocomplete="off" />
        </label>
      </div>
      <details class="compact-settings-details">
        <summary><span>高级参数</span><span>搜索、处理恢复和来源门禁</span></summary>
        <div class="runtime-config-form radar-config-form">
          ${numberInput("请求超时（秒）", "usRadarSearchTimeoutInput", 5, 180, config.searchTimeoutSeconds || "30", escapeHtml)}
          ${numberInput("候选总处理超时（秒）", "usRadarEnrichmentTimeoutInput", 30, 900, config.enrichmentTimeoutSeconds || "180", escapeHtml)}
          ${numberInput("最多整理次数", "usRadarMaxEnrichmentAttemptsInput", 1, 5, config.maxEnrichmentAttempts || "2", escapeHtml)}
          ${numberInput("最多发布尝试次数", "usRadarMaxPublishAttemptsInput", 1, 5, config.maxPublishAttempts || "2", escapeHtml)}
          ${numberInput("发布失败重试间隔（秒）", "usRadarPublishRetryDelayInput", 60, 86400, config.publishRetryDelaySeconds || "1800", escapeHtml)}
          ${numberInput("证据耗尽转等待前保留天数（0=立即转入）", "usRadarLowConfidenceRetentionInput", 0, 365, config.lowConfidenceRetentionDays || "3", escapeHtml)}
          <label>证据耗尽自动转入等待
            <select id="usRadarAutoArchiveInsufficientEvidenceInput">${options("启用", "禁用", config.autoArchiveInsufficientEvidenceEnabled || "1", escapeHtml)}</select>
          </label>
          <label>搜索地址
            <input id="usRadarDirectBingBaseUrlInput" type="url" value="${escapeHtml(config.directBingBaseUrl || "https://www.bing.com")}" placeholder="https://www.bing.com" autocomplete="off" />
          </label>
          ${numberInput("最少来源数", "usRadarMinSourcesInput", 2, 10, config.minSources || "2", escapeHtml)}
          ${numberInput("最少强来源数", "usRadarMinStrongSourcesInput", 1, 10, config.minStrongSources || "1", escapeHtml)}
        </div>
      </details>
    `;
  }

  function numberInput(label, id, min, max, value, escapeHtml) {
    return `<label>${label}<input id="${id}" type="number" min="${min}" max="${max}" value="${escapeHtml(value)}" autocomplete="off" /></label>`;
  }

  function options(enabledLabel, disabledLabel, value, escapeHtml) {
    return `${renderOption("1", enabledLabel, value || "0", escapeHtml)}${renderOption("0", disabledLabel, value || "0", escapeHtml)}`;
  }

  const api = { renderConfigForm };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyViewRadarConfigRenderer = api;
})(typeof window !== "undefined" ? window : globalThis);
