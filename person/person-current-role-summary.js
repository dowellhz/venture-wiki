(function initPersonCurrentRoleSummary(global) {
  "use strict";

  function resolvePersonCurrentRoleSummary(entry = {}) {
    const profile = entry.personProfile || {};
    const rows = readCurrentRoleRows(entry);
    const currentTitle = meaningfulValue(profile.currentTitle)
      || rows.map((row) => meaningfulValue(row.role)).find(Boolean)
      || "";
    const currentCompanies = uniqueStrings([
      ...(Array.isArray(profile.currentCompanies) ? profile.currentCompanies : []),
      ...splitCompanyNames(entry.sections?.关联公司),
      ...rows.map((row) => row.companyName)
    ]);
    return { currentTitle, currentCompanies };
  }

  function resolvePersonCurrentRoleForCompany(entry = {}, companyName = "") {
    const target = normalizeName(companyName);
    if (!target) return { matched: false, role: "" };
    const row = readCurrentRoleRows(entry)
      .find((item) => normalizeName(item.companyName) === target);
    return row
      ? { matched: true, role: meaningfulValue(row.role) }
      : { matched: false, role: "" };
  }

  function readCurrentRoleRows(entry = {}) {
    const sections = entry.sections || {};
    const candidates = [
      ...splitLines(sections.当前任职).map((line) => ({ line, assumeCurrent: true })),
      ...splitLines(sections.当前身份).map((line) => ({ line, assumeCurrent: true })),
      ...splitLines(sections.工作经历).map((line) => ({ line, assumeCurrent: false }))
    ];
    const rows = [];
    const seen = new Set();
    for (const candidate of candidates) {
      if (!candidate.assumeCurrent && !isCurrentRoleLine(candidate.line)) continue;
      const row = parseStructuredRoleLine(candidate.line);
      if (!row) continue;
      const key = `${normalizeName(row.companyName)}|${normalizeName(row.role)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(row);
    }
    return rows;
  }

  function parseStructuredRoleLine(line = "") {
    const parts = String(line || "").split(/\s*[·｜|]\s*/).map(clean).filter(Boolean);
    if (parts.length < 2) return null;
    const companyName = meaningfulValue(parts[0]);
    const role = meaningfulValue(parts[1]);
    if (!companyName || !role) return null;
    return { companyName, role };
  }

  function isCurrentRoleLine(line = "") {
    return /当前任职|至今|present/i.test(String(line || ""));
  }

  function splitCompanyNames(value) {
    return String(value || "").split(/[、,，;；\n]+/).map(meaningfulValue).filter(Boolean);
  }

  function splitLines(value) {
    return String(value || "").split(/\n+/).map(clean).filter(Boolean);
  }

  function uniqueStrings(values = []) {
    return Array.from(new Set(values.map(meaningfulValue).filter(Boolean)));
  }

  function meaningfulValue(value) {
    const text = clean(value);
    if (!text || /^(?:待补充|任职信息待补充|关联公司待补充|未知|暂无)$/i.test(text)) return "";
    return text;
  }

  function normalizeName(value) {
    return clean(value).toLocaleLowerCase("zh-Hans-CN");
  }

  function clean(value) {
    return String(value || "").trim();
  }

  const api = {
    readCurrentRoleRows,
    resolvePersonCurrentRoleForCompany,
    resolvePersonCurrentRoleSummary,
    splitCompanyNames
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.PersonCurrentRoleSummary = api;
})(typeof window !== "undefined" ? window : globalThis);
