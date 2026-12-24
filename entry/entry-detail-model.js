{
  const entryDetailModelGlobal = window;
  const companyDetailSectionOrder = entryDetailModelGlobal.WikiCompanyDetailSectionOrder
    || (typeof require === "function" ? require("../shared/company-detail-section-order.js") : null);
  const companyDetailSectionProjection = entryDetailModelGlobal.WikiCompanyDetailSectionProjection
    || (typeof require === "function" ? require("../shared/company-detail-section-projection.js") : null);
  const COMPANY_DETAIL_CORE_SECTIONS = companyDetailSectionOrder?.COMPANY_DETAIL_CORE_SECTIONS || [];
  const US_COMPANY_DETAIL_CORE_SECTIONS = companyDetailSectionOrder.US_COMPANY_DETAIL_CORE_SECTIONS;
  const COMPANY_INTRO_COVERED_SECTIONS = companyDetailSectionProjection?.COMPANY_INTRO_COVERED_SECTIONS || new Set();
  const COMPANY_DETAIL_VISIBLE_SECTIONS = companyDetailSectionProjection?.COMPANY_DETAIL_VISIBLE_SECTIONS || new Set();

  function getVisibleEntrySections(entry) {
    if (entry?.renderMode === "markdown") return [];
    return getVisibleCompanySections(entry);
  }

  function getVisibleCompanySections(entry = {}) {
    if (entry?.type === "公司") {
      return companyDetailSectionProjection?.projectCompanyEntrySections?.(entry) || [];
    }
    return Object.entries(entry?.sections || {})
      .filter(([title, content]) => isVisibleEntrySection(entry, title, content));
  }

  function getVisibleUsCompanySections(entry = {}) {
    return getVisibleCompanySections(entry);
  }

  function isUsCompanyDetailEntry(entry = {}) {
    if (entry?.__usCompanyEntryLike || entry?.usCompanyNative || entry?.type === "US公司") return true;
    const tags = Array.isArray(entry?.tags) ? entry.tags : [];
    return tags.includes("US") && tags.includes("US雷达");
  }

  function isRenderableFormattedSection(entry = {}, title = "", formatted = null) {
    if (entry?.type !== "公司") return false;
    return Boolean(companyDetailSectionProjection?.isRenderableCompanyFormattedSection?.(title, formatted));
  }

  function getCompanyDetailCoreSections(entry = {}) {
    return [
      ...(isUsCompanyDetailEntry(entry)
        ? US_COMPANY_DETAIL_CORE_SECTIONS
        : COMPANY_DETAIL_CORE_SECTIONS)
    ];
  }

  function isVisibleEntrySection(entry = {}, title = "", content = "") {
    const sectionTitle = String(title || "").trim();
    const text = String(content || "").trim();
    if (!sectionTitle || !text) return false;
    if (entry?.type !== "公司") return true;
    return Boolean(companyDetailSectionProjection?.isVisibleCompanyEntrySection?.(sectionTitle, text));
  }

  function isPlaceholderOnlySection(text = "") {
    return Boolean(companyDetailSectionProjection?.isPlaceholderOnlyCompanySection?.(text));
  }

  function hasCompanyIntroModule(companyIntro = "", title = "") {
    return Boolean(companyDetailSectionProjection?.hasCompanyIntroModule?.(companyIntro, title));
  }

  function isCompanyIntroSectionCovered(companyIntro = "", sectionTitle = "") {
    return Boolean(companyDetailSectionProjection?.isCompanyIntroSectionCovered?.(companyIntro, sectionTitle));
  }

  function buildEntryToc(entry, sectionEntries) {
    if (entry?.renderMode === "markdown") {
      if (entry?.type === "行业") return [];
      return [
        ...(entry?.summary ? [{ label: "摘要", id: "entry-summary" }] : []),
        ...(entry?.companyIntro ? [{ label: "研究报告", id: "entry-company-intro" }] : [])
      ];
    }
    if (entry?.type !== "公司") {
      const entryBodyLabel = entry?.type === "人物" ? "人物档案" : "正文";
      const entryBodyId = entry?.type === "人物" ? "entry-person-intro" : "entry-company-intro";
      const entryBody = getEntryBodyText(entry);
      const shouldShowEntryBody = Boolean(entryBody) && !isHiddenPersonCompanyTemplateIntro(entry);
      return [
        ...(entry?.summary ? [{ label: "摘要", id: "entry-summary" }] : []),
        ...(shouldShowEntryBody ? [{ label: entryBodyLabel, id: entryBodyId }] : []),
        ...(sectionEntries || []).map(([title], index) => ({ label: title, id: `entry-section-${index + 1}` }))
      ];
    }
    const sectionTocItems = [];
    let sectionIndex = 0;
    const blocks = companyDetailSectionOrder?.buildCompanyDetailSectionBlocks?.(sectionEntries || [])
      || (sectionEntries || []).map((entry) => ({ kind: "section", entry }));
    for (const block of blocks) {
      if (block.kind === "group") {
        sectionTocItems.push({ label: block.title, id: `entry-section-group-${block.key}` });
        continue;
      }
      sectionIndex += 1;
      sectionTocItems.push({ label: block.entry?.[0], id: `entry-section-${sectionIndex}` });
    }
    return [
      ...(entry?.companyIntro ? [{ label: "公司介绍", id: "entry-company-intro" }] : []),
      ...sectionTocItems,
      { label: "时间线", id: "entry-timeline" }
    ];
  }

  function buildEntrySourceRows(sources, deps) {
    return (sources || []).flatMap((source) => {
      const refs = citationRefsForSource(source, deps);
      return refs.map((ref) => ({ source, ref }));
    });
  }

  function citationRefsForSource(source, deps = {}) {
    const { isHttpUrl, sourceArchiveUrl, browserFileDownloadUrl } = deps;
    const referenceProfile = buildReferenceEvidenceProfile(deps.referenceText, deps.entryTitle);
    const refs = [];
    if (!source) return refs;
    const publicPages = Array.isArray(source.publicPages) ? source.publicPages : [];
    const hasUploadedFile = isFileReferenceSource(source, publicPages) && Boolean(
      source.uploadedFile?.text ||
      source.originalPath ||
      /^browser-local:|^pasted:/i.test(String(source.path || "")) ||
      (source.archivePath && !publicPages.length)
    );
    if (hasUploadedFile) {
      refs.push({
        kind: "file",
        index: -1,
        href: source.uploadedFile?.text
          ? browserFileDownloadUrl(source)
          : sourceArchiveUrl(source.id, "uploaded.txt", { download: true }),
        label: `${source.title || "入库文件"} 下载`,
        sourceTitle: source.title || "上传文件",
        summary: source.summary || "",
        typeLabel: source.type?.includes("+") ? "员工上传资料" : (source.type || "文件上传资料")
      });
    }
    const seenUrls = new Set();
    publicPages.forEach((page, index) => {
      if (isHttpUrl(page.url)) {
        const urlKey = normalizeReferenceUrl(page.url);
        if (!hasUsablePageEvidence(page) || seenUrls.has(urlKey)) return;
        if (looksLikeSearchResultPage(page)) return;
        if (referenceProfile.hasReferenceText && !pageSupportsReferenceText(page, referenceProfile)) return;
        seenUrls.add(urlKey);
        refs.push({
          kind: "url",
          index,
          href: page.url,
          label: page.title || `网页来源 ${index + 1}`,
          sourceTitle: page.title || page.url || `网页来源 ${index + 1}`,
          summary: page.searchSummary || page.searchSnippet || "",
          typeLabel: "互联网检索资料"
        });
      }
    });
    if (!refs.length && isHttpUrl(source.path)) {
      refs.push({
        kind: "url",
        index: -1,
        href: source.path,
        label: source.title || source.path,
        sourceTitle: source.title || source.path,
        summary: source.summary || "",
        typeLabel: "互联网检索资料"
      });
    }
    return refs;
  }

  function hasUsablePageEvidence(page = {}) {
    return Boolean(String(
      page.rawText ||
      page.rawMarkdown ||
      page.text ||
      page.markdown ||
      page.searchSummary ||
      page.searchSnippet ||
      ""
    ).trim());
  }

  function normalizeReferenceUrl(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    try {
      const url = new URL(raw);
      ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "spm", "scm"].forEach((key) => url.searchParams.delete(key));
      url.hash = "";
      return url.toString().replace(/\/+$/, "").toLowerCase();
    } catch {
      return raw.replace(/\/+$/, "").toLowerCase();
    }
  }

  function looksLikeSearchResultPage(page = {}) {
    const text = [page.title, page.searchSummary, page.searchSnippet, String(page.rawText || "").slice(0, 300)]
      .filter(Boolean)
      .join(" ");
    return /站内搜索|搜索结果|search results|site search/i.test(text);
  }

  function buildReferenceEvidenceProfile(referenceText, entryTitle) {
    const text = String(referenceText || "");
    const title = String(entryTitle || "").trim();
    const tokens = Array.from(new Set([
      ...extractMaterialTokens(text),
      ...extractBusinessTerms(text),
      ...extractPersonTokens(text)
    ])).filter((token) => token && token !== title).slice(0, 80);
    return {
      title,
      normalizedTitle: normalizeForEvidence(title),
      tokens: tokens.map((token) => ({ raw: token, normalized: normalizeForEvidence(token), material: isMaterialToken(token) }))
        .filter((token) => token.normalized.length >= 2),
      hasReferenceText: Boolean(text.trim())
    };
  }

  function pageSupportsReferenceText(page = {}, profile = {}) {
    const pageText = normalizeForEvidence([
      page.title,
      page.rawText,
      page.rawMarkdown,
      page.text,
      page.markdown,
      page.searchSummary,
      page.searchSnippet
    ].filter(Boolean).join("\n"));
    if (!pageText) return false;
    const titleHit = profile.normalizedTitle && pageText.includes(profile.normalizedTitle);
    const matched = (profile.tokens || []).filter((token) => pageText.includes(token.normalized));
    const materialMatches = matched.filter((token) => token.material).length;
    const rawTextLength = String(page.rawText || page.rawMarkdown || page.text || page.markdown || "").trim().length;
    if (rawTextLength < 80) return titleHit && materialMatches >= 2;
    if (titleHit && materialMatches >= 1) return true;
    return titleHit && matched.length >= 3;
  }

  function extractMaterialTokens(text) {
    return String(text || "").match(/(?:\d+(?:\.\d+)?\s*(?:%|亿元|万元|万美元|亿美元|人民币|美元|人|家|台|颗|股|港元)|[A-G](?:\+{1,2})?轮|Pre[-\s]?A轮?|IPO|港交所|港股|科创板|上市|招股|基石认购|领投|跟投)/gi) || [];
  }

  function extractBusinessTerms(text) {
    const matches = String(text || "").match(/[\u4e00-\u9fa5A-Za-z0-9]{4,18}(?:芯片|融资|投资|上市|招股|港股|港交所|大模型|机器人|智算|视觉|推理|客户|产品|收入|营收|利润|估值|CEO|创始人|董事长)/g) || [];
    return matches.map((item) => item.replace(/^[，。；、\s]+|[，。；、\s]+$/g, ""));
  }

  function extractPersonTokens(text) {
    return String(text || "").match(/[\u4e00-\u9fa5·]{2,8}(?:博士|先生|女士|CEO|创始人|董事长|首席执行官)?/g) || [];
  }

  function isMaterialToken(token) {
    return /(?:\d+(?:\.\d+)?\s*(?:%|亿元|万元|万美元|亿美元|人民币|美元|人|家|台|颗|股|港元)|[A-G](?:\+{1,2})?轮|Pre[-\s]?A轮?|IPO|港交所|港股|科创板|上市|招股|基石认购|领投|跟投|CEO|创始人|董事长|首席执行官)/i.test(String(token || ""));
  }

  function normalizeForEvidence(text) {
    return String(text || "")
      .replace(/\[[A-Z]\d+\]/gi, "")
      .replace(/[^\u4e00-\u9fa5A-Za-z0-9.%+-]+/g, "")
      .toLowerCase()
      .trim();
  }

  function isFileReferenceSource(source, publicPages = []) {
    const title = String(source?.title || "");
    const type = String(source?.type || "");
    const channel = String(source?.channel || "");
    const path = String(source?.path || "");
    if (/当前正文|正文快照/.test(`${title} ${type} ${channel}`)) return false;
    if (/空白入库/.test(title)) return false;
    if (!/上传|文件|员工/.test(type) && /互联网|检索|自动补全|融资雷达/.test(`${type} ${channel}`)) return false;
    if (/^(?:company-only|entry-only):\/\//i.test(path)) return false;
    if (publicPages.length && !/上传|文件|员工/.test(`${type} ${channel}`)) return false;
    return true;
  }

  function isHiddenPersonCompanyTemplateIntro(entry = {}) {
    if (entry.type !== "人物") return false;
    const text = getEntryBodyText(entry);
    const hits = (text.match(/\d+[.、]\s*(一句话简介|公司基本信息|创始团队|公司定位|产品与服务|技术与能力|商业模式|市场与行业|客户与案例|经营进展|融资与股东)/g) || []).length;
    return hits >= 1 || /公司基本信息\s+公司名称[:：]/.test(text);
  }

  function getEntryBodyText(entry = {}) {
    if (entry.type === "人物") {
      return String(entry.personProfile?.profileText || entry.sections?.人物简介 || "").trim();
    }
    return String(entry.companyIntro || "").trim();
  }

  entryDetailModelGlobal.WikiEntryDetailModel = {
    COMPANY_DETAIL_CORE_SECTIONS,
    COMPANY_INTRO_COVERED_SECTIONS,
    COMPANY_DETAIL_VISIBLE_SECTIONS,
    getCompanyDetailCoreSections,
    getVisibleEntrySections,
    getVisibleUsCompanySections,
    isRenderableFormattedSection,
    isVisibleEntrySection,
    isPlaceholderOnlySection,
    buildEntryToc,
    buildEntrySourceRows,
    citationRefsForSource,
    hasCompanyIntroModule,
    isCompanyIntroSectionCovered,
    isUsCompanyDetailEntry
  };
}
