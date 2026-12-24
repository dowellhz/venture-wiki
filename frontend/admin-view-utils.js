(function initWikiAdminViewUtils(global) {
  const SECRET_INPUT_ATTRS = 'autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-form-type="other"';

  function renderOption(value, label, current, escapeHtml) {
    const safeValue = normalizeOptionValue(value);
    const safeLabel = normalizeOptionValue(label) || safeValue || "未命名";
    return `<option value="${escapeHtml(safeValue)}" ${normalizeOptionValue(current) === safeValue ? "selected" : ""}>${escapeHtml(safeLabel)}</option>`;
  }

  function secretInputAttrs() {
    return SECRET_INPUT_ATTRS;
  }

  function normalizeOptionValue(value) {
    if (value === undefined || value === null) return "";
    return String(value);
  }

  function normalizeEndpointUrlForView(value) {
    const url = normalizeOptionValue(value).replace(/\/+$/, "");
    return /\/chat\/completions(?:\?.*)?$/.test(url) || !url ? url : `${url}/chat/completions`;
  }

  function normalizeAnthropicEndpointUrlForView(value) {
    const url = normalizeOptionValue(value).replace(/\/+$/, "");
    return /\/messages(?:\?.*)?$/.test(url) || !url ? url : `${url}/messages`;
  }

  function formatAuditTime(value) {
    if (!value) return "";
    return global.WikiDateUtils?.formatDisplayTimestamp(value) || "";
  }

  function formatModelTestResult(modelTestResult) {
    if (!modelTestResult) return "未测试";
    if (modelTestResult.pending) return "测试中...";
    if (modelTestResult.ok) return `连接正常 · ${modelTestResult.latencyMs} ms`;
    return `连接失败 · ${summarizeConnectionError(modelTestResult.error)}`;
  }

  function formatWebSearchTestResult(result) {
    if (!result) return "未测试";
    if (result.pending) {
      if (result.action === "saveSearch") return "正在保存搜索配置...";
      if (result.action === "save") return "正在保存联网搜索配置...";
      return "测试中...";
    }
    if (result.message) return result.message;
    if (result.ok) {
      if (result.kind === "openDeepResearch") return `Deep Research 正常 · ${result.latencyMs} ms`;
      if (result.kind === "chromiumSearch") {
        const engines = Array.isArray(result.engines) && result.engines.length ? ` · 引擎 ${result.engines.join(" + ")}` : "";
        const failures = Array.isArray(result.unresponsiveEngines) && result.unresponsiveEngines.length
          ? ` · 部分失败 ${result.unresponsiveEngines.map((item) => Array.isArray(item) ? `${item[0]}/${item[1]}` : String(item)).join(", ")}`
          : "";
        return `Chromium Search 正常 · ${result.latencyMs} ms · 结果 ${result.resultCount || 0} 条${engines}${failures}`;
      }
      const uses = result.webSearchRequests !== undefined ? ` · 搜索 ${result.webSearchRequests} 次` : "";
      const results = result.results !== undefined ? ` · 结果 ${result.results} 条` : "";
      return `连接正常 · ${result.latencyMs} ms${uses}${results}`;
    }
    return `连接失败 · ${summarizeConnectionError(result.error)}`;
  }

  function summarizeConnectionError(error) {
    const value = normalizeOptionValue(error || "未知错误");
    if (/Expected .*JSON|JSON at position|Unexpected/.test(value)) return "模型返回 JSON 格式不完整";
    if (/模型未返回 JSON 对象/.test(value)) return "模型未返回 JSON 对象";
    if (/模型返回为空/.test(value)) return "模型返回为空";
    if (/HTTP\s+401|unauthorized|invalid api key/i.test(value)) return "API Key 无效";
    if (/abort|timeout|timed out/i.test(value)) return "请求超时";
    return value.length > 48 ? `${value.slice(0, 48)}...` : value;
  }

  const api = {
    renderOption,
    secretInputAttrs,
    normalizeOptionValue,
    normalizeEndpointUrlForView,
    normalizeAnthropicEndpointUrlForView,
    formatAuditTime,
    formatModelTestResult,
    formatWebSearchTestResult,
    summarizeConnectionError
  };

  global.WikiAdminViewUtils = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
