(function initWikiPersonFactSections(global) {
  function createPersonFactSections({
    acceptedFacts,
    buildProfileSummary,
    profileCurrentRoleFacts,
    dedupePersonWorkFacts,
    mergeCurrentWorkFacts,
    preferCareerProfileFacts,
    factCompletenessScore,
    isDisplayableWorkFact,
    isDisplayableEducationFact,
    factCompanyName,
    formatFactForSection,
    factDisplayKey,
    normalizeEvidence,
    normalizeDisplayLine,
    stripPersonBoilerplate,
    isPersonBoilerplateText,
    canonicalFactUrl,
    sourceTypeLabel,
    MANAGED_PERSON_SECTIONS
  } = {}) {
    function buildSectionsFromFacts(entry = {}) {
      const accepted = acceptedFacts(entry);
      const sections = preserveUnmanagedSections(entry.sections || {});
      const profileSummary = buildProfileSummary({ ...entry, personFacts: accepted }) || entry.summary || "";
      const currentRoles = profileCurrentRoleFacts({ ...entry, personFacts: accepted });
      const currentCompanyNames = Array.from(new Set(currentRoles.map((fact) => factCompanyName(fact.normalizedValue || fact.value || {})).filter(Boolean)));
      const workHistory = dedupePersonWorkFacts(preferCareerProfileFacts(accepted.filter((fact) => fact.factType === "work_experience" && isDisplayableWorkFact(fact))));
      const workFacts = mergeCurrentWorkFacts([...currentRoles, ...workHistory]);
      const education = preferCareerProfileFacts(accepted.filter((fact) => fact.factType === "education" && isDisplayableEducationFact(fact)));
      const news = dedupeTextFacts(accepted.filter((fact) => fact.factType === "news"));
      const newsTextFacts = news.filter((fact) => !factUrl(fact));
      const externalLinks = dedupeUrlFacts(accepted.filter((fact) => fact.factType === "external_link"));
      const projects = accepted.filter(isProjectLikeFact);
      const insights = buildInsightFacts(accepted);

      sections.人物摘要 = profileSummary || "待补充";
      sections.人物简介 = sections.人物摘要;
      if (currentCompanyNames.length) sections.关联公司 = currentCompanyNames.join("、");
      else delete sections.关联公司;
      sections.当前任职 = formatFacts(currentRoles, "待补充");
      sections.当前身份 = sections.当前任职;
      sections.工作经历 = formatFacts(workFacts, "待补充");
      sections.教育经历 = formatFacts(education, "待补充");
      sections["创业/项目经历"] = formatFacts(projects, "待补充");
      if (insights.length) sections.观点与成果 = formatInsightFacts(insights);
      else delete sections.观点与成果;
      delete sections.研究与成果;
      sections.相关新闻 = formatFacts(newsTextFacts, "待补充");
      delete sections.发表观点;
      sections.公开链接 = formatFacts(externalLinks, "待补充");
      sections.外部链接 = sections.公开链接;
      sections.来源备注 = buildSourceNote(entry, accepted);
      return sections;
    }

    function preserveUnmanagedSections(sections = {}) {
      const next = {};
      for (const [key, value] of Object.entries(sections || {})) {
        if (!MANAGED_PERSON_SECTIONS.has(String(key || "").trim())) next[key] = value;
      }
      return next;
    }

    function formatFacts(facts = [], fallback = "") {
      const rows = [];
      const seen = new Set();
      for (const fact of facts || []) {
        const line = formatFactForSection(fact);
        if (!line) continue;
        const key = factDisplayKey(fact, line);
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(line);
      }
      return rows.length ? rows.join("\n") : fallback;
    }

    function isProjectLikeFact(fact = {}) {
      if (fact.factType !== "work_experience") return false;
      if (!isDisplayableWorkFact(fact)) return false;
      const value = fact.normalizedValue || fact.value || {};
      if (value.isCurrent || /当前|至今|present/i.test(String(value.period || value.endDate || ""))) return false;
      const text = Object.values(value).join(" ");
      return /创始|联合创始|Founder|Co-Founder|项目|系统|产品|FARS|AI4AI|创业/i.test(text);
    }

    function dedupeUrlFacts(facts = []) {
      const byKey = new Map();
      for (const fact of facts || []) {
        const value = fact.normalizedValue || fact.value || {};
        const url = canonicalFactUrl(value.url || value.sourceUrl || "");
        const label = normalizeDisplayLine(value.label || value.title || value.claim || value.summary || value.sourceName || "");
        const key = url ? `url:${url}` : `label:${label}`;
        if (!key.replace(/^(url|label):/, "")) continue;
        const current = byKey.get(key);
        if (!current || factCompletenessScore(fact) > factCompletenessScore(current)) byKey.set(key, fact);
      }
      return Array.from(byKey.values());
    }

    function factUrl(fact = {}) {
      const value = fact.normalizedValue || fact.value || {};
      return String(value.url || value.sourceUrl || "").trim();
    }

    function dedupeTextFacts(facts = []) {
      const rows = [];
      const seenUrls = new Set();
      for (const fact of facts || []) {
        const value = fact.normalizedValue || fact.value || {};
        const url = canonicalFactUrl(value.url || "");
        if (url && seenUrls.has(url)) continue;
        const textKey = normalizeDisplayLine(value.title || value.claim || value.summary || formatFactForSection(fact));
        if (!textKey) continue;
        if (rows.some((row) => textKeysOverlap(textKey, row.textKey))) continue;
        if (url) seenUrls.add(url);
        rows.push({ fact, textKey });
      }
      return rows.map((row) => row.fact);
    }

    function textKeysOverlap(left = "", right = "") {
      if (!left || !right) return false;
      if (left === right || left.includes(right) || right.includes(left)) return true;
      const shorter = Math.min(left.length, right.length);
      if (shorter < 18) return false;
      let same = 0;
      const rightChars = new Set(Array.from(right));
      for (const char of Array.from(left)) {
        if (rightChars.has(char)) same += 1;
      }
      return same / shorter >= 0.82;
    }

    function buildInsightFacts(facts = []) {
      return dedupeTextFacts((facts || []).filter((fact) => fact.factType === "opinion")).slice(0, 6);
    }

    function formatInsightFacts(facts = []) {
      const rows = [];
      const seen = new Set();
      for (const fact of facts || []) {
        const row = formatInsightFact(fact);
        if (!row) continue;
        const key = normalizeDisplayLine(row);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        rows.push(row);
        if (rows.length >= 4) break;
      }
      return rows.length ? rows.join("\n") : "待补充";
    }

    function formatInsightFact(fact = {}) {
      const value = fact.normalizedValue || fact.value || {};
      const summary = stripPersonBoilerplate(String(value.summary || value.claim || value.title || value.text || "")).replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
      if (!summary) return "";
      if (isPersonBoilerplateText(summary)) return "";
      const url = String(value.url || value.sourceUrl || "").trim();
      return [summary, url ? `原文：${url}` : ""].filter(Boolean).join(" · ");
    }

    function buildSourceNote(entry = {}, facts = []) {
      const evidenceIds = new Set(facts.flatMap((fact) => fact.evidenceIds || []));
      const evidence = (Array.isArray(entry.evidence) ? entry.evidence : [])
        .map(normalizeEvidence)
        .filter((item) => evidenceIds.has(item.id));
      if (!evidence.length) return "待补充";
      const sourceNames = Array.from(new Set(evidence.map((item) => item.sourceName || sourceTypeLabel(item.sourceType)).filter(Boolean))).slice(0, 5);
      const sourceTypes = Array.from(new Set(evidence.map((item) => sourceTypeLabel(item.sourceType)).filter(Boolean))).slice(0, 4);
      return [
        `已接入 ${evidence.length} 个来源。`,
        sourceNames.length ? `主要来源：${sourceNames.join("、")}。` : "",
        sourceTypes.length ? `来源类型：${sourceTypes.join("、")}。` : ""
      ].filter(Boolean).join("");
    }

    return { buildSectionsFromFacts };
  }

  const api = { createPersonFactSections };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonFactSections = api;
})(typeof window !== "undefined" ? window : globalThis);
