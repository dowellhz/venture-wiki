(function initWikiPersonFactFormatter(global) {
  const utils = typeof require === "function"
    ? require("./person-fact-utils.js")
    : global.WikiPersonFactUtils;
  const education = typeof require === "function"
    ? require("./person-fact-education.js")
    : global.WikiPersonFactEducation;
  const {
    normalizeDisplayLine,
    stripPersonBoilerplate,
    isPersonBoilerplateText,
    compactPeriod
  } = utils;
  const { isDisplayableEducationFact } = education;

  function createPersonFactFormatter({ factCompanyName } = {}) {
    function formatFactForSection(fact = {}) {
      const value = fact.normalizedValue || fact.value || {};
      if (fact.factType === "profile") return value.summary || value.text || "";
      if (fact.factType === "current_role") return formatWorkFactForSection(value, "关联公司", "职务");
      if (fact.factType === "work_experience") return formatWorkFactForSection(value, "组织", "职位");
      if (fact.factType === "education") {
        if (!isDisplayableEducationFact(fact)) return "";
        return `${value.school}${value.degree ? ` · ${value.degree}` : ""}${value.field ? ` · ${value.field}` : ""}${compactPeriod(value) ? ` · ${compactPeriod(value)}` : ""}`;
      }
      if (fact.factType === "news") return appendFactUrl(value.title || value.summary || "", value.url || value.sourceUrl);
      if (fact.factType === "opinion") return appendFactUrl(value.claim || value.summary || "", value.url || value.sourceUrl);
      if (fact.factType === "external_link") return [value.label || value.title || value.url, value.url].filter(Boolean).join(" · ");
      if (fact.factType === "risk") return value.neutralSummary || value.event || "";
      return Object.values(value).filter(Boolean).join(" · ");
    }

    function formatWorkFactForSection(value = {}, organizationFallback = "组织", roleFallback = "职位") {
      const details = [
        factCompanyName(value) || value.companyName || organizationFallback,
        value.role || value.title || roleFallback,
        value.period || compactPeriod(value) || (value.isCurrent ? "当前任职" : ""),
        value.location || ""
      ].filter(Boolean);
      return [details.join(" · "), value.description || ""].filter(Boolean).join("\n");
    }

    return {
      formatFactForSection,
      formatWorkFactForSection
    };
  }

  function appendFactUrl(text = "", url = "") {
    const cleaned = stripPersonBoilerplate(String(text || "")).trim();
    if (!cleaned || isPersonBoilerplateText(cleaned)) return "";
    return [cleaned, String(url || "").trim()].filter(Boolean).join(" · ");
  }

  function factDisplayKey(fact = {}, line = "") {
    const value = fact.normalizedValue || fact.value || {};
    const url = String(value.url || "").trim().replace(/[#?].*$/, "");
    if (url) return `${fact.factType}:url:${url}`;
    return `${fact.factType}:text:${normalizeDisplayLine(line)}`;
  }

  const api = {
    createPersonFactFormatter,
    appendFactUrl,
    factDisplayKey
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonFactFormatter = api;
})(typeof window !== "undefined" ? window : globalThis);
