(function initWikiPersonFactUtils(global) {
  function normalizeDisplayLine(value = "") {
    return String(value || "")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/[“”"'‘’\s，,。；;：:、·｜|（）()【】\[\]-]+/g, "")
      .toLowerCase()
      .slice(0, 120);
  }

  function stripPersonBoilerplate(text = "") {
    return String(text || "")
      .replace(/平台声明[:：]?[^。！？!?；;\n]{0,220}?搜狐仅提供信息存储空间服务/g, " ")
      .replace(/该文观点仅代表作者本人[，,；;、\s]*搜狐号系信息发布平台[，,；;、\s]*搜狐仅提供信息存储空间服务/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function isPersonBoilerplateText(text = "") {
    return /平台声明|该文观点仅代表作者本人|搜狐号系信息发布平台|搜狐仅提供信息存储空间服务/.test(String(text || ""));
  }

  function canonicalFactUrl(value = "") {
    return String(value || "").trim().replace(/[#?].*$/, "").replace(/\/+$/, "");
  }

  function compactPeriod(value = {}) {
    if (value.period) return value.period;
    if (value.startDate || value.endDate) return [value.startDate, value.endDate || (value.isCurrent ? "至今" : "")].filter(Boolean).join(" - ");
    return "";
  }

  function normalizeDate(value) {
    const text = String(value || "").trim();
    const match = text.match(/(\d{4})(?:[-/.年](\d{1,2}))?(?:[-/.月](\d{1,2}))?/);
    if (!match) return "";
    const year = match[1];
    const month = match[2] ? match[2].padStart(2, "0") : "";
    const day = match[3] ? match[3].padStart(2, "0") : "";
    return [year, month, day].filter(Boolean).join("-");
  }

  function sourceTypeLabel(type) {
    return ({
      internal: "内部数据",
      official: "官方来源",
      career_profile: "职业资料",
      database: "商业数据库",
      media: "新闻媒体",
      social: "社交媒体",
      academic: "学术来源",
      regulatory: "监管司法",
      manual: "人工来源"
    })[type] || "来源";
  }

  function compactText(value, limit = 160) {
    return String(value || "").replace(/\s+/g, " ").trim().slice(0, limit);
  }

  function stableId(prefix, parts = []) {
    const text = parts.map((item) => String(item || "")).join("|");
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
    return `${prefix}_${Math.abs(hash).toString(36)}`;
  }

  const api = {
    normalizeDisplayLine,
    stripPersonBoilerplate,
    isPersonBoilerplateText,
    canonicalFactUrl,
    compactPeriod,
    normalizeDate,
    sourceTypeLabel,
    compactText,
    stableId
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonFactUtils = api;
})(typeof window !== "undefined" ? window : globalThis);
