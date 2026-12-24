const { cleanInlineMarkdown } = require("./entry-pdf-markdown.js");
const { isHttpUrl } = require("./entry-pdf-entry-rules.js");
const { renderWeightedTable } = require("./entry-pdf-layout.js");
const { withPdfFont } = require("./entry-pdf-fonts.js");
const {
  contentWidth,
  ensureSpace
} = require("./pdf-core/pdf-pagination-policy.js");
const { PDF_THEME } = require("./pdf-core/pdf-theme.js");

function buildPdfSourceRows(sources, entry, state) {
  let count = 0;
  return (sources || []).flatMap((source) => {
    const refs = citationRefsForPdfSource(source, entry);
    const sourceRows = refs.map((ref) => ({ source, ref }));
    return sourceRows.map(({ source: rowSource, ref }) => {
      count += 1;
      const title = cleanInlineMarkdown(ref?.sourceTitle || rowSource.title || `来源 ${count}`);
      const detail = sourceDetailForPdfRef(rowSource, ref);
      const referenceCode = sourceReferenceCode(entry, state, rowSource, ref);
      const refUrl = pdfReferenceUrl(rowSource, ref);
      return {
        no: referenceCode || `REF${count}`,
        sourceText: title,
        refText: referenceDisplayDetail(detail, refUrl) || "-",
        refUrl,
        time: cleanInlineMarkdown(rowSource.createdAt || "").slice(0, 10)
      };
    });
  });
}

function citationRefsForPdfSource(source, entry = null) {
  const refs = [];
  if (!source) return refs;
  const publicPages = Array.isArray(source.publicPages) ? source.publicPages : [];
  const referenceProfile = buildReferenceEvidenceProfile(buildEntryReferenceText(entry), entry?.title || "");
  const hasUploadedFile = isFileReferenceSource(source, publicPages) && Boolean(
    source.uploadedFile?.text ||
    source.originalPath ||
    /^browser-local:|^pasted:|^feishu-file:/i.test(String(source.path || "")) ||
    (source.archivePath && !publicPages.length)
  );
  if (hasUploadedFile) {
    refs.push({
      kind: "file",
      index: -1,
      sourceTitle: source.title || "上传文件",
      summary: source.summary || "",
      typeLabel: source.type?.includes("+") ? "员工上传资料" : (source.type || "文件上传资料")
    });
  }
  const seenUrls = new Set();
  publicPages.forEach((page, index) => {
    if (!isHttpUrl(page?.url)) return;
    const urlKey = normalizeReferenceUrl(page.url);
    if (!hasUsablePageEvidence(page) || seenUrls.has(urlKey)) return;
    if (looksLikeSearchResultPage(page)) return;
    if (referenceProfile.hasReferenceText && !pageSupportsReferenceText(page, referenceProfile)) return;
    seenUrls.add(urlKey);
    refs.push({
      kind: "url",
      index,
      href: page.url,
      sourceTitle: page.title || page.url || `网页来源 ${index + 1}`,
      summary: page.searchSummary || page.searchSnippet || "",
      typeLabel: "互联网检索资料"
    });
  });
  if (!refs.length && isHttpUrl(source.path)) {
    refs.push({
      kind: "url",
      index: -1,
      href: source.path,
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

function buildEntryReferenceText(entry = null) {
  if (!entry) return "";
  return [
    entry.title,
    entry.summary,
    entry.companyIntro,
    ...Object.entries(entry.sections || {}).flatMap(([title, value]) => [title, value])
  ].filter(Boolean).join("\n");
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

function looksLikeSearchResultPage(page = {}) {
  const text = [page.title, page.searchSummary, page.searchSnippet, String(page.rawText || "").slice(0, 300)]
    .filter(Boolean)
    .join(" ");
  return /站内搜索|搜索结果|search results|site search/i.test(text);
}

function isFileReferenceSource(source, publicPages = []) {
  const title = String(source?.title || "");
  const type = String(source?.type || "");
  const channel = String(source?.channel || "");
  const sourcePath = String(source?.path || "");
  if (/当前正文|正文快照/.test(`${title} ${type} ${channel}`)) return false;
  if (/空白入库/.test(title)) return false;
  if (!/上传|文件|员工/.test(type) && /互联网|检索|自动补全|融资雷达/.test(`${type} ${channel}`)) return false;
  if (/^(?:company-only|entry-only):\/\//i.test(sourcePath)) return false;
  if (publicPages.length && !/上传|文件|员工/.test(`${type} ${channel}`)) return false;
  return true;
}

function sourceDetailForPdfRef(source, ref) {
  if (!source) return "";
  const fallbackTitle = source.title || source.filename || source.uploadedFile?.filename || source.uploadedFile?.name || "";
  if (ref?.kind === "url") return ref.href || source.path || "";
  const uploadedFile = source.uploadedFile || {};
  if (ref?.kind === "file") {
    const detail = uploadedFile.filename || uploadedFile.name || source.filename || source.originalPath || source.path || source.archivePath || "";
    return isInternalSourcePath(detail) ? fallbackTitle : detail;
  }
  const detail = source.path || source.url || source.archivePath || "";
  return isInternalSourcePath(detail) ? fallbackTitle : detail;
}

function isInternalSourcePath(value) {
  return /^(?:browser-local|pasted|feishu-file|company-only|entry-only):\/\//i.test(String(value || ""));
}

function pdfReferenceUrl(source, ref) {
  const value = ref?.kind === "url" ? (ref.href || source?.path || "") : "";
  return isHttpUrl(value) ? value : "";
}

function sourceReferenceCode(entry, state, source, ref) {
  const entryCode = entryReferenceCode(entry, state);
  const sourceNo = entrySourceOrdinal(entry, source);
  const sourceCode = `${entryCode}-${String(sourceNo || 0).padStart(2, "0")}`;
  if (ref?.kind === "url" && Number.isInteger(ref.index) && ref.index >= 0) return `${sourceCode}-P${ref.index + 1}`;
  if (ref?.kind === "file") return `${sourceCode}-F`;
  return sourceCode;
}

function entryReferenceCode(entry, state) {
  const entries = (state.entries || [])
    .filter((item) => item?.type === "公司")
    .slice()
    .sort((a, b) => String(a.id || "").localeCompare(String(b.id || "")) || String(a.title || "").localeCompare(String(b.title || ""), "zh-Hans-CN"));
  const index = entries.findIndex((item) => item.id === entry?.id);
  const number = index >= 0 ? index + 1 : 0;
  return `C${String(number).padStart(3, "0")}`;
}

function entrySourceOrdinal(entry, source) {
  const ids = entry?.sourceIds || [];
  const index = ids.findIndex((id) => id === source?.id);
  return index >= 0 ? index + 1 : 0;
}

function shortenSourceDetail(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (text.length <= 220) return text;
  return `${text.slice(0, 180)}...${text.slice(-36)}`;
}

function renderSourceReferenceTable(doc, rows) {
  if (rows.length <= 2) {
    renderCompactSourceReferences(doc, rows);
    return;
  }
  const header = ["编号", "标题", "来源", "时间"];
  const tableRows = [header, ...rows.map((row) => [row.no, row.sourceText || "-", row.refText || "-", row.time || "-"])];
  const cellLinks = [header.map(() => "")].concat(rows.map((row) => ["", "", row.refUrl || "", ""]));
  renderWeightedTable(doc, tableRows, [0.14, 0.46, 0.24, 0.16], {
    cellLinks,
    fontSize: 9,
    headerFontSize: 9,
    minRowHeight: 26,
    padding: 6
  });
}

function renderCompactSourceReferences(doc, rows) {
  const left = doc.page.margins.left;
  const width = contentWidth(doc);
  rows.forEach((row) => {
    const markerWidth = 78;
    const title = row.sourceText || row.refText || "来源";
    const meta = [row.refText, row.time].filter((item) => item && item !== "-").join(" · ");
    withPdfFont(doc, { role: "sans", bold: true }, () => {
      doc.fontSize(8.7);
    });
    const titleHeight = doc.heightOfString(title, {
      width: width - markerWidth,
      lineGap: 2.8
    });
    const height = Math.max(30, titleHeight + (meta ? 14 : 0) + 8);
    ensureSpace(doc, height + 4);
    const y = doc.y;
    withPdfFont(doc, { role: "sans" }, () => {
      doc.fontSize(8.3).fillColor(PDF_THEME.colors.muted).text(row.no || "REF", left, y + 2, {
        width: markerWidth - 8,
        lineBreak: false,
        ellipsis: true
      });
    });
    withPdfFont(doc, { role: "sans", bold: true }, () => {
      doc.fontSize(8.9).fillColor(PDF_THEME.colors.ink).text(title, left + markerWidth, y, {
        width: width - markerWidth,
        lineGap: 2.8,
        link: row.refUrl || undefined,
        underline: false
      });
    });
    if (meta) {
      withPdfFont(doc, { role: "body" }, () => {
        doc.fontSize(8.1).fillColor(PDF_THEME.colors.subtle).text(meta, left + markerWidth, y + titleHeight + 3, {
          width: width - markerWidth,
          lineGap: 2.4,
          link: row.refUrl || undefined,
          underline: false
        });
      });
    }
    doc.y = y + height;
    doc.x = left;
  });
  doc.moveDown(0.35);
}

function referenceDisplayDetail(detail = "", url = "") {
  if (!url) return shortenSourceDetail(detail);
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return shortenSourceDetail(detail);
  }
}

module.exports = {
  buildPdfSourceRows,
  citationRefsForPdfSource,
  sourceDetailForPdfRef,
  renderSourceReferenceTable,
  referenceDisplayDetail,
  renderCompactSourceReferences
};
