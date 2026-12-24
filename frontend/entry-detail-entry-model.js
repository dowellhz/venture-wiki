(function initWikiEntryDetailEntryModel(global) {
  function create() {
  function buildEntryBreadcrumbItems(entry = {}) {
    if (isUsCompanyEntry(entry)) {
      return [{ label: "US", restoreUsRoute: true }, { label: entry.title }];
    }
    return [{ label: "知识目录", action: "home" }, { label: entry.type, type: entry.type, restoreCompanyRoute: entry.type === "公司", restorePersonRoute: entry.type === "人物" }, { label: entry.title }];
  }

  function isReadOnlyMarkdownReport(entry = {}) {
    return isMarkdownReportEntry(entry);
  }

  function isMarkdownReportEntry(entry = {}) {
    return ["行业", "速递"].includes(entry?.type) && (entry?.renderMode === "markdown" || entry?.renderMode == null || entry?.renderMode === "");
  }

  function isUsCompanyEntry(entry = {}) {
    if (entry?.type !== "公司") return false;
    if (entry.__usCompanyEntryLike || entry.usCompanyNative) return true;
    const tags = Array.isArray(entry.tags) ? entry.tags : [];
    const sourceIds = Array.isArray(entry.sourceIds) ? entry.sourceIds : [];
    const marker = [
      entry.origin,
      entry.jobOrigin,
      entry.channel,
      entry.sourceType,
      entry.uploader,
      entry.usCompanyRadar?.source,
      entry.usCompanyRadar?.candidateId,
      ...tags,
      ...sourceIds
    ].map((value) => String(value || "").trim()).filter(Boolean).join(" ");
    return /us_company_radar|US雷达|US公司雷达|\bUS\b/.test(marker);
  }

  const US_COMPANY_INTRO_COVERED_SECTIONS = new Set([
    "一句话简介",
    "公司基本信息",
    "公司介绍",
    "技术与能力",
    "市场与行业",
    "客户与案例",
    "融资与股东",
    "融资信息"
  ]);

  function filterUsCompanySections(sectionEntries = []) {
    return (sectionEntries || [])
      .filter(([title]) => !US_COMPANY_INTRO_COVERED_SECTIONS.has(String(title || "").trim()))
      .map(([title, body]) => [title, sanitizeUsCompanyLeadBody(body)]);
  }

  function sanitizeUsCompanyLeadBody(value = "") {
    return String(value || "")
      .replace(/(?:\n\s*)?\d{1,2}[.、]\s*(?:融资与股东|融资信息)[\s\S]*$/m, "")
      .trim();
  }

  function filterSeededPersonSections(sectionEntries = []) {
    const covered = new Set([
      "人物摘要",
      "人物档案",
      "人物简介",
      "当前任职",
      "当前身份",
      "工作经历",
      "教育经历",
      "教育背景",
      "创业/项目经历",
      "观点与成果",
      "研究与成果",
      "关联公司",
      "行业分类",
      "相关新闻",
      "发表观点",
      "公开链接",
      "外部链接",
      "来源备注",
      "一句话简介",
      "公司基本信息",
      "创始团队",
      "公司定位",
      "产品与服务",
      "技术与能力",
      "商业模式",
      "市场与行业",
      "客户与案例",
      "经营进展",
      "融资与股东",
      "融资信息"
    ]);
    return (sectionEntries || []).filter(([title]) => !covered.has(String(title || "").trim()));
  }

  function shouldRenderEntryLeadSection(entry = {}) {
    const body = getEntryLeadBody(entry);
    if (!body) return false;
    if (entry.type === "人物") return false;
    if (entry.type !== "人物") return true;
    return !looksLikeCompanyTemplateBody(body);
  }

  function getEntryLeadBody(entry = {}) {
    if (entry.type === "人物") {
      return String(entry.personProfile?.profileText || entry.sections?.人物简介 || "").trim();
    }
    const body = String(entry.companyIntro || "").trim();
    return isUsCompanyEntry(entry) ? sanitizeUsCompanyLeadBody(body) : body;
  }

  function looksLikeCompanyTemplateBody(value = "") {
    const text = String(value || "");
    const hits = (text.match(/\d+[.、]\s*(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东|融资信息)/g) || []).length;
    return hits >= 1 || /公司基本信息\s+公司名称[:：]/.test(text);
  }

    return { buildEntryBreadcrumbItems, filterSeededPersonSections, filterUsCompanySections, getEntryLeadBody, isMarkdownReportEntry, isReadOnlyMarkdownReport, isUsCompanyEntry, sanitizeUsCompanyLeadBody, shouldRenderEntryLeadSection };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiEntryDetailEntryModel = api;
})(typeof window !== "undefined" ? window : globalThis);
