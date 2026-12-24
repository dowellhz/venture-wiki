(function initWikiPersonFactEducation(global) {
  const utils = typeof require === "function"
    ? require("./person-fact-utils.js")
    : global.WikiPersonFactUtils;
  const { stripPersonBoilerplate, normalizeDate } = utils;

  function normalizeEducationFactValue(value = {}) {
    const clean = { ...(value || {}) };
    clean.school = normalizeEducationSchool(clean.school || clean.organization || "");
    clean.field = normalizeEducationField(clean.field || "");
    clean.startDate = normalizeDate(clean.startDate || "");
    clean.endDate = normalizeDate(clean.endDate || "");
    return clean;
  }

  function normalizeEducationSchool(value = "") {
    const text = stripPersonBoilerplate(String(value || ""))
      .replace(/^(学校|院校|教育经历|毕业院校|就读院校)\s*[:：]\s*/g, "")
      .replace(/\s+(学校|院校|教育经历|毕业院校|就读院校)$/g, "")
      .replace(/^(学校|院校|教育经历|毕业院校|就读院校)$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (isEducationPlaceholder(text)) return "";
    if (!isValidEducationSchool(text)) return "";
    return text;
  }

  function normalizeEducationField(value = "") {
    const text = stripPersonBoilerplate(String(value || ""))
      .replace(/^(专业|领域|研究方向|方向)\s*[:：]\s*/g, "")
      .replace(/\s+(专业|领域|研究方向|方向)$/g, "")
      .replace(/^(专业|领域|研究方向|方向)$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (isEducationPlaceholder(text)) return "";
    if (!text || isSuspiciousEducationField(text)) return "";
    return text;
  }

  function isDisplayableEducationFact(fact = {}) {
    const value = fact.normalizedValue || fact.value || {};
    const school = normalizeEducationSchool(value.school || value.organization || "");
    if (!school) return false;
    return !isSuspiciousEducationField(value.field || "");
  }

  function isValidEducationSchool(value = "") {
    const text = String(value || "").trim();
    if (text.length < 2 || text.length > 80) return false;
    const schoolMarkers = ["大学", "学院", "学校", "University", "Institute", "School", "College", "商学院"];
    if (!schoolMarkers.some((marker) => text.toLowerCase().includes(marker.toLowerCase()))) return false;
    const narrativeMarkers = ["他拥有", "她拥有", "其拥有", "毕业于", "就读于", "获得", "获", "保送", "攻读", "完成", "先后", "年先后", "在读", "博士是", "硕士是", "先生是", "女士是", "现任", "曾任", "担任", "年从", "从"];
    if (narrativeMarkers.some((marker) => text.includes(marker))) return false;
    const roleMarkers = ["教授", "导师", "讲师", "研究员", "院士", "博士后", "博士生导师", "硕士生导师"];
    if (roleMarkers.some((marker) => text.includes(marker))) return false;
    const chineseDelimiters = ["、", "，", "。", "；", "："];
    if (chineseDelimiters.some((marker) => text.includes(marker))) return false;
    if (text.startsWith("在") || text.startsWith("于") || text.startsWith("年") || text.startsWith("后")) return false;
    return true;
  }

  function isSuspiciousEducationField(value = "") {
    const text = String(value || "").trim();
    if (!text) return false;
    const schoolMarkers = ["大学", "学院", "学校", "University", "Institute", "School", "College"];
    const narrativeMarkers = ["毕业", "就读", "获得", "保送", "攻读", "完成", "先后", "拥有", "教授", "导师", "讲师", "研究员", "院士", "博士后", "博士生导师", "硕士生导师"];
    return schoolMarkers.some((marker) => text.toLowerCase().includes(marker.toLowerCase()))
      || narrativeMarkers.some((marker) => text.includes(marker));
  }

  function isEducationPlaceholder(value = "") {
    return /^(学校|院校|专业|领域|方向|研究方向|教育经历|毕业院校|就读院校|待补充|暂无|无)$/.test(String(value || "").trim());
  }

  const api = {
    normalizeEducationFactValue,
    normalizeEducationSchool,
    normalizeEducationField,
    isDisplayableEducationFact,
    isValidEducationSchool,
    isSuspiciousEducationField,
    isEducationPlaceholder
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonFactEducation = api;
})(typeof window !== "undefined" ? window : globalThis);
