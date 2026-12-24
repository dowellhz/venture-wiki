"use strict";

(function initCompanyDetailSectionOrder(global) {
  const COMPANY_DETAIL_BASE_CORE_SECTIONS = Object.freeze([
    "公司简介",
    "公司定位",
    "投资领域",
    "CEO",
    "创始团队",
    "核心业务",
    "产品与服务",
    "经营进展",
    "商业模式",
    "本轮融资",
    "融资历史",
    "财务与经营数据",
    "风险与问题",
    "观点"
  ]);
  const INVESTMENT_ANALYSIS_SECTION_TITLES = Object.freeze([
    "竞争格局与差异化",
    "技术与产品壁垒"
  ]);
  const US_COMPANY_DETAIL_CORE_SECTIONS = Object.freeze([
    ...COMPANY_DETAIL_BASE_CORE_SECTIONS,
    ...INVESTMENT_ANALYSIS_SECTION_TITLES
  ]);
  const COMPANY_DETAIL_SECTION_GROUPS = Object.freeze([
    Object.freeze({
      key: "investment-analysis",
      title: "投资分析",
      sectionTitles: INVESTMENT_ANALYSIS_SECTION_TITLES
    })
  ]);
  const DOMESTIC_COMPANY_DETAIL_CORE_SECTIONS = Object.freeze([
    ...COMPANY_DETAIL_BASE_CORE_SECTIONS,
    ...INVESTMENT_ANALYSIS_SECTION_TITLES
  ]);
  const COMPANY_DETAIL_CORE_SECTIONS = DOMESTIC_COMPANY_DETAIL_CORE_SECTIONS;
  const sectionPosition = new Map(COMPANY_DETAIL_CORE_SECTIONS.map((title, index) => [title, index]));
  const sectionGroupByTitle = new Map(
    COMPANY_DETAIL_SECTION_GROUPS.flatMap((group) => group.sectionTitles.map((title) => [title, group]))
  );

  function orderCompanyDetailSectionEntries(sectionEntries = []) {
    return (Array.isArray(sectionEntries) ? sectionEntries : [])
      .map((entry, index) => ({ entry, index }))
      .sort((left, right) => sectionRank(left.entry) - sectionRank(right.entry) || left.index - right.index)
      .map(({ entry }) => entry);
  }

  function sectionRank(entry = []) {
    const title = String(entry?.[0] || "").trim();
    const group = sectionGroupByTitle.get(title);
    if (group) {
      return COMPANY_DETAIL_CORE_SECTIONS.length + 1 + group.sectionTitles.indexOf(title);
    }
    return sectionPosition.has(title) ? sectionPosition.get(title) : COMPANY_DETAIL_CORE_SECTIONS.length;
  }

  function companyDetailSectionGroup(title = "") {
    return sectionGroupByTitle.get(String(title || "").trim()) || null;
  }

  function buildCompanyDetailSectionBlocks(sectionEntries = []) {
    const blocks = [];
    const emittedGroups = new Set();
    for (const entry of orderCompanyDetailSectionEntries(sectionEntries)) {
      const group = companyDetailSectionGroup(entry?.[0]);
      if (group && !emittedGroups.has(group.key)) {
        blocks.push({ kind: "group", key: group.key, title: group.title });
        emittedGroups.add(group.key);
      }
      blocks.push({ kind: "section", entry });
    }
    return blocks;
  }

  const api = {
    COMPANY_DETAIL_CORE_SECTIONS,
    COMPANY_DETAIL_BASE_CORE_SECTIONS,
    COMPANY_DETAIL_SECTION_GROUPS,
    DOMESTIC_COMPANY_DETAIL_CORE_SECTIONS,
    INVESTMENT_ANALYSIS_SECTION_TITLES,
    US_COMPANY_DETAIL_CORE_SECTIONS,
    buildCompanyDetailSectionBlocks,
    companyDetailSectionGroup,
    orderCompanyDetailSectionEntries
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  if (global) global.WikiCompanyDetailSectionOrder = api;
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this));
