"use strict";

(function initCompanyDetailSectionProjection(root, factory) {
  const sectionOrder = root?.WikiCompanyDetailSectionOrder
    || (typeof require === "function" ? require("./company-detail-section-order.js") : null);
  const sectionResponsibility = root?.WikiCompanySectionResponsibility
    || (typeof require === "function" ? require("./company-section-responsibility.js") : null);
  const api = factory({ sectionOrder, sectionResponsibility });
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.WikiCompanyDetailSectionProjection = api;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this), function createCompanyDetailSectionProjection({
  sectionOrder,
  sectionResponsibility
}) {
  const COMPANY_DETAIL_VISIBLE_SECTIONS = new Set([
    ...(sectionOrder?.COMPANY_DETAIL_CORE_SECTIONS || []),
    "行业地位",
    "竞争对手",
    "近期动态",
    "客户与案例",
    "官网",
    "成立时间",
    "总部/所在地",
    "客户/案例"
  ]);
  const COMPANY_INTRO_COVERED_SECTIONS = new Set(
    Object.keys(sectionResponsibility?.COMPANY_INTRO_MODULES_BY_SECTION || {})
  );
  const PLACEHOLDER_SECTION_RE = /当前来源未找到(?:(?:与「[^」]+」相关的)|相关)?可确认信息|需补充材料|人工核验|待补充|待核验|暂无(?:可确认内容)?|不详/gi;
  const DUPLICATE_RULES = Object.freeze({
    核心业务: Object.freeze([{ owner: "公司简介", threshold: 0.9 }]),
    产品与服务: Object.freeze([{ owner: "核心业务", threshold: 0.9 }]),
    近期动态: Object.freeze([{ owner: "经营进展", threshold: 0.76 }]),
    客户与案例: Object.freeze([
      { owner: "经营进展", threshold: 0.82 },
      { owner: "产品与服务", threshold: 0.82 },
      { owner: "核心业务", threshold: 0.86 }
    ]),
    "客户/案例": Object.freeze([
      { owner: "经营进展", threshold: 0.82 },
      { owner: "产品与服务", threshold: 0.82 },
      { owner: "核心业务", threshold: 0.86 }
    ]),
    行业地位: Object.freeze([
      { owner: "公司定位", threshold: 0.88 },
      { owner: "观点", threshold: 0.88 }
    ]),
    竞争对手: Object.freeze([
      { owner: "风险与问题", threshold: 0.88 },
      { owner: "观点", threshold: 0.88 }
    ])
  });

  function projectCompanyDetailSections(sectionEntries = []) {
    const entries = Array.isArray(sectionEntries) ? sectionEntries : [];
    const ordered = sectionOrder?.orderCompanyDetailSectionEntries?.(entries) || [...entries];
    const availableTitles = new Set(ordered.map((entry) => String(entry?.[0] || "").trim()).filter(Boolean));
    const retained = [];
    const retainedByTitle = new Map();
    for (const entry of ordered) {
      if (!Array.isArray(entry)) continue;
      const title = String(entry[0] || "").trim();
      if (!title || isCompanyDetailSectionDuplicate(title, entry[1], retainedByTitle, availableTitles)) continue;
      retained.push(entry);
      retainedByTitle.set(title, entry[1]);
    }
    return retained;
  }

  function projectCompanyEntrySections(entry = {}) {
    const sections = Object.entries(entry?.sections || {})
      .filter(([title, content]) => isVisibleCompanyEntrySection(title, content));
    const visibleTitles = new Set(sections.map(([title]) => String(title || "").trim()));
    for (const [title, formatted] of Object.entries(entry?.formattedSections || {})) {
      const sectionTitle = String(title || "").trim();
      if (
        visibleTitles.has(sectionTitle)
        || !isRenderableCompanyFormattedSection(sectionTitle, formatted)
      ) {
        continue;
      }
      sections.push([sectionTitle, ""]);
      visibleTitles.add(sectionTitle);
    }
    const intro = String(entry?.companyIntro || "").trim();
    const visibleSections = !intro
      ? sections
      : sections.filter(([title, content]) => !isCompanyIntroSectionCovered(intro, title, content));
    return projectCompanyDetailSections(visibleSections);
  }

  function isVisibleCompanyEntrySection(title = "", content = "") {
    const sectionTitle = String(title || "").trim();
    const text = String(content || "").trim();
    if (!sectionTitle || !text || !COMPANY_DETAIL_VISIBLE_SECTIONS.has(sectionTitle)) return false;
    return !isPlaceholderOnlyCompanySection(text);
  }

  function isRenderableCompanyFormattedSection(title = "", formatted = null) {
    const sectionTitle = String(title || "").trim();
    if (!COMPANY_DETAIL_VISIBLE_SECTIONS.has(sectionTitle)) return false;
    if (["融资历史", "本轮融资"].includes(sectionTitle)) {
      return formatted?.kind === "financingData"
        && Array.isArray(formatted.rounds)
        && formatted.rounds.length > 0;
    }
    if (sectionTitle === "财务与经营数据") {
      return formatted?.kind === "financialData"
        && Array.isArray(formatted.tables)
        && formatted.tables.some((table) => (
          Array.isArray(table?.headers)
          && table.headers.length > 1
          && Array.isArray(table?.rows)
          && table.rows.length > 0
        ));
    }
    return false;
  }

  function isPlaceholderOnlyCompanySection(text = "") {
    const normalized = String(text || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/[|:\-—_.,，。；;！!？?\s]/g, "")
      .trim();
    if (!normalized) return true;
    const withoutPlaceholders = normalized
      .replace(PLACEHOLDER_SECTION_RE, "")
      .replace(/[或和及与]/g, "")
      .trim();
    return !withoutPlaceholders;
  }

  function hasCompanyIntroModule(companyIntro = "", title = "") {
    const normalizedTitle = String(title || "").trim();
    if (!normalizedTitle) return false;
    const escapedTitle = normalizedTitle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:^|\\n)\\s*\\d{1,2}[.、]\\s*${escapedTitle}(?:\\s|[:：]|\\n|$)`)
      .test(String(companyIntro || ""));
  }

  function isCompanyIntroSectionCovered(companyIntro = "", sectionTitle = "", sectionContent = "") {
    const title = String(sectionTitle || "").trim();
    if (!title || !COMPANY_INTRO_COVERED_SECTIONS.has(title)) return false;
    const modules = sectionResponsibility?.companyIntroModulesForSection?.(title) || [title];
    if (modules.some((moduleTitle) => hasCompanyIntroModule(companyIntro, moduleTitle))) return true;
    const normalize = sectionResponsibility?.comparableCompanySectionText;
    if (typeof normalize !== "function") return false;
    const intro = normalize(companyIntro);
    const section = normalize(sectionContent);
    return Boolean(section && intro === section);
  }

  function isCompanyDetailSectionDuplicate(title, content, retainedByTitle, availableTitles = new Set()) {
    if (
      title === "竞争对手"
      && (retainedByTitle.has("竞争格局与差异化") || availableTitles.has("竞争格局与差异化"))
    ) {
      return true;
    }
    const rules = DUPLICATE_RULES[String(title || "").trim()] || [];
    for (const rule of rules) {
      if (!(retainedByTitle instanceof Map) || !retainedByTitle.has(rule.owner)) continue;
      if (hasHighConfidenceOverlap(content, retainedByTitle.get(rule.owner), rule.threshold)) return true;
    }
    return false;
  }

  function hasHighConfidenceOverlap(leftValue, rightValue, threshold) {
    const normalize = sectionResponsibility?.comparableCompanySectionText;
    const overlap = sectionResponsibility?.companySectionOverlap;
    if (typeof normalize !== "function" || typeof overlap !== "function") return false;
    const left = normalize(leftValue);
    const right = normalize(rightValue);
    if (!left || !right) return false;
    if (left === right) return true;
    if (Math.min(left.length, right.length) < 12) return false;
    return overlap(leftValue, rightValue) >= threshold;
  }

  return {
    COMPANY_DETAIL_VISIBLE_SECTIONS,
    COMPANY_INTRO_COVERED_SECTIONS,
    DUPLICATE_RULES,
    hasHighConfidenceOverlap,
    hasCompanyIntroModule,
    isCompanyIntroSectionCovered,
    isCompanyDetailSectionDuplicate,
    isPlaceholderOnlyCompanySection,
    isRenderableCompanyFormattedSection,
    isVisibleCompanyEntrySection,
    projectCompanyDetailSections,
    projectCompanyEntrySections
  };
});
