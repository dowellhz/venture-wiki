(function initWikiPersonDirectorySeededPersonSupport(global) {
  function cleanAggregatedText(value) {
    return String(value || "")
      .replace(/\[[A-Z]\d+(?:-[A-Z0-9]+)?(?:-P\d+)?\]/gi, "")
      .replace(/\s+/g, " ").trim();
  }
  function aggregateCompanySectionItems(items = [], fallback = "待补充") {
    const rows = [];
    const seen = new Set();
    for (const item of items || []) {
      const companyName = String(item?.companyName || "").trim();
      const text = cleanAggregatedText(item?.text || "");
      if (!text) continue;
      const key = `${companyName}:${text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(`${companyName ? `${companyName}：` : ""}${text}`);
    }
    return rows.length ? rows.join("\n") : fallback;
  }
  const normalizePersonKey = (value) => String(value || "").toLowerCase().replace(/\s+/g, "").trim();
  function stableSlug(value) {
    const text = normalizePersonKey(value);
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
    return `${Math.abs(hash).toString(36)}_${encodeURIComponent(text).replace(/%/g, "").slice(0, 28)}`;
  }
  const dedupeStrings = (values = []) => Array.from(new Set(values.map((item) => String(item || "").trim()).filter(Boolean)));
  function cleanPersonName(value) {
    return String(value || "").replace(/^[\s:：\-]+|[\s:：\-]+$/g, "").replace(/^(为|是|由)/, "")
      .replace(/(负责.*|毕业.*|曾任.*|历任.*|创办.*)$/g, "").trim();
  }
  const isMissingInfoText = (value) => /当前来源未找到|未找到.*可确认信息|可确认信息|需补充材料|人工核验|未披露|未知|暂无|不详/.test(String(value || ""));
  function isUsablePersonName(value) {
    const text = String(value || "").trim();
    if (text.length < 2 || text.length > 40 || /[。；;,，]/.test(text) || isMissingInfoText(text)) return false;
    if (/未披露|未知|暂无|不详|创始团队|管理团队|核心团队|董事会|投资人|公司|当前来源|可确认信息|需补充|人工核验|相关/.test(text)) return false;
    if (/大学|学院|博士|硕士|本科|毕业|曾任|历任|负责|董事|经理|法定代表|创始人|首席执行官|CEO/.test(text)) return false;
    return !/\d|https?:|www\.|@/.test(text) && /[\u4e00-\u9fa5A-Za-z]/.test(text);
  }
  const api = {
    aggregateCompanySectionItems, cleanAggregatedText, normalizePersonKey, stableSlug,
    dedupeStrings, cleanPersonName, isMissingInfoText, isUsablePersonName
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonDirectorySeededPersonSupport = api;
})(typeof window !== "undefined" ? window : globalThis);
