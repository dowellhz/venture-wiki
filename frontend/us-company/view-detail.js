(function initWikiUsCompanyViewDetail(global) {
  const shared = global.WikiUsCompanyViewShared || (typeof require !== "undefined" ? require("./view-shared.js") : {});
  const sourceView = global.WikiUsCompanyViewDetailSources || (typeof require !== "undefined" ? require("./view-detail-sources.js") : {});
  const { escapeHtmlAttribute, formatShortDate } = shared;
  const { appendUsCompanyIndependentSources, renderUsCompanySourceSupplementForm } = sourceView;
function renderUsCompanyDetailPage({ detail, loading, loadingTitle = "", error, escapeHtml, formatAuditTime, directoryCategory = "", renderUsCompanyEntryArticle = null }) {
  if (loading) return `
    <article class="wiki-article directory-article">
      ${renderUsCompanyDetailBreadcrumb(loadingTitle || "加载中", escapeHtml, directoryCategory)}
      <div class="entry-loading">${escapeHtml(loadingTitle ? `正在加载 ${loadingTitle}` : "正在加载详情")}</div>
    </article>
  `;
  if (error) return `
    <article class="wiki-article directory-article">
      ${renderUsCompanyDetailBreadcrumb("加载失败", escapeHtml, directoryCategory)}
      <div class="empty">${escapeHtml(error)}</div>
    </article>
  `;
  const company = detail?.company || {};
  const sources = Array.isArray(detail?.sources) ? detail.sources : [];
  const versions = Array.isArray(detail?.versions) ? detail.versions : [];
  const entry = normalizeUsCompanyDetailEntry(detail?.entry || buildUsCompanyEntryFromDetail(company, sources, versions), company);
  if (entry && typeof renderUsCompanyEntryArticle === "function") {
    const articleHtml = replaceUsCompanyDetailBreadcrumb(
      rewriteUsCompanyDetailDownloadActions(renderUsCompanyEntryArticle(entry), company.id || entry.id || ""),
      renderUsCompanyDetailBreadcrumb(entry.title || company.title || company.nameEn || "海外公司", escapeHtml, directoryCategory)
    );
    return appendUsCompanyIndependentSources(
      articleHtml,
      entry,
      sources,
      {
        escapeHtml,
        formatAuditTime,
        sourceProcessingAttempts: detail?.sourceProcessingAttempts || []
      }
    );
  }
  return `
    <article class="wiki-article directory-article">
      ${renderUsCompanyDetailBreadcrumb("渲染失败", escapeHtml, directoryCategory)}
      <div class="empty">US 公司详情渲染器未配置</div>
    </article>
  `;
}

function replaceUsCompanyDetailBreadcrumb(html = "", breadcrumb = "") {
  const article = String(html || "");
  const replacement = String(breadcrumb || "");
  if (!replacement) return article;
  const pattern = /<nav class="wiki-breadcrumb" aria-label="面包屑">[\s\S]*?<\/nav>/;
  if (pattern.test(article)) return article.replace(pattern, replacement);
  const articleIndex = article.indexOf(">");
  if (article.startsWith("<article") && articleIndex >= 0) return `${article.slice(0, articleIndex + 1)}${replacement}${article.slice(articleIndex + 1)}`;
  return `${replacement}${article}`;
}

function rewriteUsCompanyDetailDownloadActions(html = "", companyId = "") {
  const id = String(companyId || "").trim();
  if (!id) return String(html || "");
  return String(html || "")
    .replace(/data-download-entry-pdf="[^"]*"/g, `data-download-us-company-pdf="${escapeHtmlAttribute(id)}"`)
    .replace(/data-download-entry-markdown="[^"]*"/g, `data-download-us-company-markdown-disabled="${escapeHtmlAttribute(id)}"`);
}

function renderUsCompanyDetailBreadcrumb(label = "", escapeHtml = (value) => String(value || ""), category = "") {
  const currentCategory = String(category || "").trim();
  return `
    <nav class="wiki-breadcrumb" aria-label="面包屑">
      <button type="button" data-us-directory-category="">海外</button><span>/</span>${currentCategory ? `<button type="button" data-us-directory-category="${escapeHtml(currentCategory)}">${escapeHtml(currentCategory)}</button><span>/</span>` : ""}<strong>${escapeHtml(label || "海外公司")}</strong>
    </nav>
  `;
}

function normalizeUsCompanyDetailEntry(entry = {}, company = {}) {
  if (!entry || typeof entry !== "object") return entry;
  const tags = Array.from(new Set(["US", "US雷达", ...(Array.isArray(entry.tags) ? entry.tags : []), ...(Array.isArray(company.tags) ? company.tags : [])]));
  return {
    ...entry,
    type: "公司",
    tags,
    origin: entry.origin || company.origin || "us_company_radar",
    channel: entry.channel || company.channel || "US雷达",
    sourceType: entry.sourceType || company.sourceType || "US公司雷达", usCompanyNative: true,
    usCompanyRadar: {
      source: "us_company_radar",
      ...(company.usCompanyRadar || {}),
      ...(entry.usCompanyRadar || {}),
      candidateId: entry.usCompanyRadar?.candidateId || company.usCompanyRadar?.candidateId || company.candidateId || company.id || entry.id || ""
    },
    __usCompanyEntryLike: true
  };
}

function buildUsCompanyEntryFromDetail(company = {}, sources = [], versions = []) {
  const title = company.title || company.nameEn || company.companyName || "海外公司";
  const summary = company.summary || company.oneLinerZh || company.descriptionZh || company.oneLinerEn || "";
  const funding = [
    company.fundingDate ? `时间：${company.fundingDate}` : "",
    company.fundingRound ? `轮次：${company.fundingRound}` : "",
    company.fundingAmount ? `金额：${company.fundingAmount}` : "",
    company.investors ? `投资方：${company.investors}` : ""
  ].filter(Boolean).join("；");
  const sections = {
    ...(company.sections || {}),
    ...(company.descriptionZh || company.oneLinerZh || company.oneLinerEn ? { 公司简介: company.descriptionZh || company.oneLinerZh || company.oneLinerEn } : {}),
    ...(funding ? { 本轮融资: funding, 融资历史: funding } : {})
  };
  return {
    ...company,
    type: "公司",
    title,
    summary,
    companyIntro: company.companyIntro || summary,
    companyIntroData: company.companyIntroData || {},
    sections,
    sources,
    sourceIds: Array.isArray(company.sourceIds) && company.sourceIds.length
      ? company.sourceIds
      : sources.map((source) => source?.id || source?.sourceId || "").filter(Boolean),
    versions,
    fieldEvidence: Array.isArray(company.fieldEvidence) ? company.fieldEvidence : [],
    timeline: buildUsCompanyEntryTimelineFromCompany(company, versions),
    tags: Array.from(new Set(["US", "US雷达", ...(Array.isArray(company.tags) ? company.tags : [])]))
  };
}

function buildUsCompanyEntryTimelineFromCompany(company = {}, versions = []) {
  const versionTimeline = buildUsCompanyVersionTimeline(versions.length ? versions : company.versions);
  if (versionTimeline.length) return versionTimeline;
  const rows = [];
  addUsCompanyTimelineEvent(rows, company.discoveredAt || company.firstSeenAt, "雷达发现公司信息");
  addUsCompanyTimelineEvent(rows, company.createdAt, "公司信息创建");
  if (company.enrichmentStatus === "succeeded") addUsCompanyTimelineEvent(rows, company.enrichedAt || company.updatedAt, "自动富集完成");
  addUsCompanyTimelineEvent(rows, company.ingestCompletedAt || company.publishedAt, "US 公司条目生成");
  addUsCompanyTimelineEvent(rows, company.updatedAt, "公司信息更新");
  const seen = new Set();
  return rows
    .filter((item) => {
      const key = `${item.date}|${item.text}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return item.date || item.text;
    })
    .sort((a, b) => timelineTime(a.rawDate) - timelineTime(b.rawDate))
    .map(({ rawDate, ...item }) => item)
    .slice(0, 20);
}

function buildUsCompanyVersionTimeline(versions = []) {
  const rows = [];
  for (const version of Array.isArray(versions) ? versions : []) {
    const createdAt = version?.createdAt || version?.created_at || version?.at || "";
    if (!createdAt) continue;
    const versionNo = Number(version.versionNo || version.version_no || 0) || "";
    const reason = String(version.reason || version.source || "版本生成").replace(/\s+/g, " ").trim();
    addUsCompanyTimelineEvent(rows, createdAt, `${versionNo ? `v${versionNo}：` : ""}${reason || "版本生成"}`);
  }
  const seen = new Set();
  return rows
    .filter((item) => {
      const key = `${item.date}|${item.text}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return item.date || item.text;
    })
    .sort((a, b) => timelineTime(a.rawDate) - timelineTime(b.rawDate))
    .map(({ rawDate, ...item }) => item)
    .slice(0, 50);
}

function addUsCompanyTimelineEvent(rows = [], value = "", text = "") {
  if (!value || !text) return;
  rows.push({ rawDate: value, date: formatTimelineTime(value), text });
}

function timelineTime(value = "") {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : Number.MAX_SAFE_INTEGER;
}

function formatTimelineTime(value = "") {
  const text = String(value || "").trim();
  if (!text) return "";
  const timestamp = Date.parse(text);
  if (!Number.isFinite(timestamp)) return formatShortDate(text);
  return new Date(timestamp).toISOString().slice(0, 16).replace("T", " ");
}
  const api = { appendUsCompanyIndependentSources, buildUsCompanyEntryFromDetail, normalizeUsCompanyDetailEntry, renderUsCompanyDetailBreadcrumb, renderUsCompanyDetailPage, renderUsCompanySourceSupplementForm, replaceUsCompanyDetailBreadcrumb, rewriteUsCompanyDetailDownloadActions };
  if (typeof module !== "undefined" && module.exports) module.exports = api; global.WikiUsCompanyViewDetail = api;
})(typeof window !== "undefined" ? window : globalThis);
