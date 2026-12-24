(function initWikiAppTypeFilterState(root) {
  const CORE_TYPES = ["公司", "人物", "行业", "速递"];
  const HIDDEN_EMPTY_TYPES = new Set(["政策法规", "内部项目"]);
  const TYPE_ORDER = [...CORE_TYPES, "政策法规", "内部项目"];

  function getTypeFilters({ current = {}, templates = {}, active = "" } = {}) {
    const entries = Array.isArray(current.entries) ? current.entries : [];
    const typeCounts = readTypeCounts(current);
    return [...new Set([...CORE_TYPES, ...Object.keys(templates)])]
      .map((type) => ({
        type,
        count: Object.prototype.hasOwnProperty.call(typeCounts, type)
          ? Number(typeCounts[type] || 0)
          : entries.filter((entry) => entry?.type === type).length,
        active: active === type
      }))
      .filter((item) => item.count > 0 || !HIDDEN_EMPTY_TYPES.has(item.type))
      .sort(compareTypeFilterOrder);
  }

  function readTypeCounts(current = {}) {
    const counts = current.counts?.byType || current.typeCounts || {};
    return counts && typeof counts === "object" ? counts : {};
  }

  function compareTypeFilterOrder(left = {}, right = {}) {
    const leftIndex = TYPE_ORDER.indexOf(left.type);
    const rightIndex = TYPE_ORDER.indexOf(right.type);
    const normalizedLeft = leftIndex >= 0 ? leftIndex : TYPE_ORDER.length;
    const normalizedRight = rightIndex >= 0 ? rightIndex : TYPE_ORDER.length;
    if (normalizedLeft !== normalizedRight) return normalizedLeft - normalizedRight;
    return String(left.type || "").localeCompare(String(right.type || ""), "zh-Hans-CN");
  }

  const api = { getTypeFilters, readTypeCounts, compareTypeFilterOrder };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.WikiAppTypeFilterState = api;
})(typeof window !== "undefined" ? window : globalThis);
