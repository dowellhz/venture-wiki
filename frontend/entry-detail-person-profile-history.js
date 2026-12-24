(function initWikiEntryDetailPersonProfileHistory(global) {
  const linksFactory = global.WikiEntryDetailPersonProfileLinks || (typeof require !== "undefined" ? require("./entry-detail-person-profile-links.js") : {});
  function getPersonFacts(entry = {}, { status = "" } = {}) {
    return (Array.isArray(entry.personFacts) ? entry.personFacts : [])
      .filter((fact) => !status || fact.status === status);
  }

  function create(deps = {}) {
    const { personDetailView } = deps;
    const links = deps.links || linksFactory.create?.(deps);
    const { normalizePersonFactText } = links;
  function formatPersonFactLine(fact = {}) {
    const value = fact.normalizedValue || fact.value || {};
    if (fact.factType === "work_experience") {
      return formatPersonWorkLine(value, "组织", "职位");
    }
    if (fact.factType === "education") {
      return `${value.school || "学校"}${value.degree ? ` · ${value.degree}` : ""}${value.field ? ` · ${value.field}` : ""}${value.period ? ` · ${value.period}` : ""}`;
    }
    if (fact.factType === "news") return [value.title || value.summary || "", value.url || ""].filter(Boolean).join(" · ");
    if (fact.factType === "opinion") return [value.claim || value.summary || "", value.url || ""].filter(Boolean).join(" · ");
    if (fact.factType === "current_role") return value.summary || formatPersonWorkLine(value, "关联公司", "职务");
    return Object.values(value).filter(Boolean).join(" · ");
  }

  function formatPersonWorkLine(value = {}, organizationFallback = "组织", roleFallback = "职位") {
    const details = [
      value.organization || value.companyName || organizationFallback,
      value.role || value.title || roleFallback,
      value.period || compactPersonFactPeriod(value) || (value.isCurrent ? "当前任职" : ""),
      value.location || ""
    ].filter(Boolean);
    return [details.join(" · "), value.description || ""].filter(Boolean).join("\n");
  }

  function buildSeededWorkExperience(entry = {}) {
    const relations = Array.isArray(entry.personProfile?.companyRelations) ? entry.personProfile.companyRelations : [];
    return relations.map((relation) => `${relation.companyName || "关联公司"} · ${relation.role || "CEO"} · 当前任职`).join("\n");
  }

  function getStructuredPersonHistoryRows(entry = {}, factType = "", fallbackText = "") {
    const profileRows = getPersonProfileHistoryRows(entry, factType);
    if (profileRows.length) return sortPersonHistoryRows(dedupePersonHistoryRows(profileRows), factType);
    const allowedTypes = factType === "work_experience" ? new Set(["current_role", "work_experience"]) : new Set([factType]);
    const rows = getPersonFacts(entry, { status: "accepted" })
      .filter((fact) => allowedTypes.has(fact.factType))
      .filter((fact) => factType !== "work_experience" || isDisplayablePersonWorkFact(fact))
      .filter((fact) => factType !== "education" || isDisplayablePersonEducationFact(fact))
      .map((fact) => personFactToHistoryRow(fact))
      .filter(Boolean);
    const dedupedRows = sortPersonHistoryRows(dedupePersonHistoryRows(rows), factType);
    if (dedupedRows.length) return dedupedRows;
    if (factType === "education") return [];
    return sortPersonHistoryRows(parsePersonHistoryRows(fallbackText, factType), factType);
  }

  function getPersonProfileHistoryRows(entry = {}, factType = "") {
    const history = factType === "education"
      ? entry.personProfile?.educationHistory
      : entry.personProfile?.workHistory;
    if (!Array.isArray(history) || !history.length) return [];
    return history
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        if (factType === "education") {
          const fact = { factType: "education", status: "accepted", normalizedValue: item };
          if (!isDisplayablePersonEducationFact(fact)) return null;
          return {
            kind: "education",
            factType: "education",
            organization: localizePersonHistoryText(item.school || item.organization || ""),
            role: [localizePersonHistoryText(item.degree || ""), localizePersonHistoryText(item.field || "")].filter(Boolean).join("，"),
            period: localizePersonHistoryText(item.period || compactPersonFactPeriod(item)),
            location: localizePersonHistoryText(item.location || ""),
            description: localizePersonHistoryText(item.description || item.summary || ""),
            sourceUrl: item.sourceUrl || item.url || "",
            sourceName: item.sourceName || "",
            sourceType: item.sourceType || ""
          };
        }
        const fact = { factType: item.isCurrent ? "current_role" : "work_experience", status: "accepted", normalizedValue: item };
        if (!isDisplayablePersonWorkFact(fact)) return null;
        return {
          kind: "work",
          factType: fact.factType,
          isCurrent: Boolean(item.isCurrent) || /当前|至今|present/i.test(String(item.period || item.endDate || "")),
          organization: localizePersonHistoryText(item.organization || item.companyName || ""),
          role: localizePersonHistoryText(item.role || item.title || ""),
          period: localizePersonHistoryText(item.period || compactPersonFactPeriod(item) || (item.isCurrent ? "当前任职" : "")),
          location: localizePersonHistoryText(item.location || ""),
          employmentType: localizePersonHistoryText(item.employmentType || ""),
          description: localizePersonHistoryText(item.description || item.summary || ""),
          sourceUrl: item.sourceUrl || item.url || "",
          sourceName: item.sourceName || "",
          sourceType: item.sourceType || ""
        };
      })
      .filter(Boolean);
  }

  function isDisplayablePersonWorkFact(fact = {}) {
    const value = fact.normalizedValue || fact.value || {};
    const organization = String(value.organization || value.companyName || "").trim();
    const role = String(value.role || value.title || "").trim();
    if (!organization || !role) return false;
    if (organization.length > 40 || role.length > 32) return false;
    if (/[。；;]/.test(`${organization}${role}`)) return false;
    if (/新闻|报道|宣布|融资|发布|揭秘|之前|目前|新年|记者|文章|来源/.test(`${organization}${role}`)) return false;
    return /(CEO|CTO|CFO|COO|创始|合伙人|董事|总经理|负责人|教授|研究员|科学家|工程师|经理|顾问|实习|Partner|Founder|Professor|Scientist|Engineer|Director|Manager|Lead|Owner|Intern)/i.test(role);
  }

  function isDisplayablePersonEducationFact(fact = {}) {
    const value = fact.normalizedValue || fact.value || {};
    const school = String(value.school || value.organization || "").trim();
    const field = String(value.field || "").trim();
    if (!school || school.length > 80) return false;
    if (!/(大学|学院|学校|University|Institute|School|College|商学院)/i.test(school)) return false;
    if (/(他拥有|她拥有|其拥有|毕业于|就读于|获得|保送|攻读|完成|先后|年先后|在读|博士是|硕士是|先生是|女士是|现任|曾任|担任|年从|从)/.test(school)) return false;
    if (/(教授|导师|讲师|研究员|院士|博士后|博士生导师|硕士生导师)/.test(school)) return false;
    if (/[、，。；：]/.test(school) || /^(在|于|年|后)/.test(school)) return false;
    if (field && /(大学|学院|学校|University|Institute|School|College|毕业|就读|获得|保送|攻读|完成|先后|拥有|教授|导师|讲师|研究员|院士|博士后|博士生导师|硕士生导师)/i.test(field)) return false;
    return true;
  }

  function personFactToHistoryRow(fact = {}) {
    const value = fact.normalizedValue || fact.value || {};
    if (fact.factType === "education") {
      return {
        kind: "education",
        factType: fact.factType,
        organization: localizePersonHistoryText(value.school || "学校"),
        role: [localizePersonHistoryText(value.degree || ""), localizePersonHistoryText(value.field || "")].filter(Boolean).join("，"),
        period: localizePersonHistoryText(value.period || compactPersonFactPeriod(value)),
        location: localizePersonHistoryText(value.location || ""),
        description: localizePersonHistoryText(value.description || value.summary || ""),
        sourceUrl: value.sourceUrl || "",
        sourceName: value.sourceName || "",
        sourceType: value.sourceType || ""
      };
    }
    return {
      kind: "work",
      factType: fact.factType,
      isCurrent: fact.factType === "current_role" || Boolean(value.isCurrent) || /当前|至今|present/i.test(String(value.period || value.endDate || "")),
      organization: localizePersonHistoryText(value.organization || value.companyName || "组织"),
      role: localizePersonHistoryText(value.role || value.title || "职位"),
      period: localizePersonHistoryText(value.period || compactPersonFactPeriod(value) || (value.isCurrent ? "当前任职" : "")),
      location: localizePersonHistoryText(value.location || ""),
      employmentType: localizePersonHistoryText(value.employmentType || ""),
      description: localizePersonHistoryText(value.description || value.summary || ""),
      sourceUrl: value.sourceUrl || "",
      sourceName: value.sourceName || "",
      sourceType: value.sourceType || ""
    };
  }

  function dedupePersonHistoryRows(rows = []) {
    const seen = new Set();
    const result = [];
    for (const row of rows || []) {
      const key = [
        row.kind || "",
        normalizePersonFactText(row.organization || ""),
        normalizePersonFactText(row.role || ""),
        normalizePersonFactText(row.period || ""),
        normalizePersonFactText(row.location || "")
      ].join(":");
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(row);
    }
    return result;
  }

  function sortPersonHistoryRows(rows = [], factType = "") {
    const indexed = (rows || []).map((row, index) => ({ row, index }));
    if (factType === "work_experience") {
      return indexed
        .sort((a, b) => {
          const currentDelta = Number(Boolean(b.row.isCurrent)) - Number(Boolean(a.row.isCurrent));
          if (currentDelta) return currentDelta;
          const timeDelta = rowSortYear(b.row) - rowSortYear(a.row);
          if (timeDelta) return timeDelta;
          return a.index - b.index;
        })
        .map((item) => item.row);
    }
    if (factType === "education") {
      const anyTime = indexed.some((item) => rowSortYear(item.row) > 0);
      return indexed
        .sort((a, b) => {
          if (anyTime) {
            const timeDelta = rowSortYear(b.row) - rowSortYear(a.row);
            if (timeDelta) return timeDelta;
          }
          const degreeDelta = educationDegreeRank(a.row) - educationDegreeRank(b.row);
          if (degreeDelta) return degreeDelta;
          return a.index - b.index;
        })
        .map((item) => item.row);
    }
    return rows;
  }

  function rowSortYear(row = {}) {
    const text = [row.period, row.description].filter(Boolean).join(" ");
    const years = Array.from(String(text || "").matchAll(/(?:19|20)\d{2}/g)).map((match) => Number(match[0])).filter(Number.isFinite);
    return years.length ? Math.max(...years) : 0;
  }

  function educationDegreeRank(row = {}) {
    const text = `${row.role || ""} ${row.organization || ""}`;
    if (/博士后|Postdoc|Postdoctoral/i.test(text)) return 2;
    if (/博士|PhD|Ph\.D/i.test(text)) return 1;
    if (/硕士|Master|MBA/i.test(text)) return 2;
    if (/本科|学士|Bachelor/i.test(text)) return 3;
    return 9;
  }

  function compactPersonFactPeriod(value = {}) {
    return personDetailView.compactPersonFactPeriod(value);
  }

  function renderPersonHistoryPanel(title, rows = []) {
    return personDetailView.renderPersonHistoryPanel(title, rows);
  }

  function parsePersonHistoryRows(value, factType = "") {
    return String(value || "")
      .split(/\n+/)
      .map((line) => line.trim())
      .filter((line) => line && !/^待补充$/.test(line))
      .map((line) => {
        const parts = line.split(/\s*[·|]\s*/).map((item) => item.trim()).filter(Boolean);
        if (factType === "education") {
          if (parts.length >= 3) return { kind: "education", organization: localizePersonHistoryText(parts[0]), role: localizePersonHistoryText(parts.slice(1, -1).join("，")), period: localizePersonHistoryText(parts[parts.length - 1] || "") };
          if (parts.length === 2) return { kind: "education", organization: localizePersonHistoryText(parts[0]), role: localizePersonHistoryText(parts[1]), period: "" };
          return { kind: "education", organization: localizePersonHistoryText(line), role: "", period: "" };
        }
        if (parts.length >= 3) return { kind: "work", organization: localizePersonHistoryText(parts[0]), role: localizePersonHistoryText(parts[1]), period: localizePersonHistoryText(parts.slice(2).join(" · ")) };
        if (parts.length === 2) return { kind: "work", organization: localizePersonHistoryText(parts[0]), role: localizePersonHistoryText(parts[1]), period: "" };
        return { kind: "work", organization: localizePersonHistoryText(line), role: "", period: "" };
      });
  }

  function renderPersonHistoryRow(row = {}) {
    return personDetailView.renderPersonHistoryRow(row);
  }

  function localizePersonHistoryText(value = "") {
    return personDetailView.localizePersonHistoryText(value);
  }

    return { buildSeededWorkExperience, compactPersonFactPeriod, dedupePersonHistoryRows, formatPersonFactLine, formatPersonWorkLine, getPersonProfileHistoryRows, getStructuredPersonHistoryRows, localizePersonHistoryText, parsePersonHistoryRows, renderPersonHistoryPanel, renderPersonHistoryRow, sortPersonHistoryRows };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryDetailPersonProfileHistory = api;
})(typeof window !== "undefined" ? window : globalThis);
