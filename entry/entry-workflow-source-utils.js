const { companyNamesEquivalentOrNested, documentMatchesEntryCompany } = require("../company/entry-integration-public.js");

function createEntryWorkflowSourceUtils({ cleanText, cleanPublicPageText, minParsedTextLength }) {
  function normalizeRegenerateSource(source) {
    if (!source) return source;
    const uploadedText = String(source.uploadedFile?.markdown || source.uploadedFile?.text || "").trim();
    const parsedText = String(source.parsedText || source.extractedMarkdown || uploadedText || "").trim();
    if (parsedText && !String(source.parsedText || "").trim()) source.parsedText = parsedText;
    if (parsedText && !String(source.extractedMarkdown || "").trim() && /上传|文件/.test(String(source.type || source.channel || ""))) {
      source.extractedMarkdown = parsedText;
    }
    const summary = String(source.summary || "").trim();
    const badSummary = !summary || /未解析到正文|未获得可用内容|当前文件未解析/.test(summary);
    if (parsedText && badSummary) source.summary = summarizeSourceText(parsedText);
    if (source.uploadedFile && parsedText) {
      source.uploadedFile = {
        ...source.uploadedFile,
        text: source.uploadedFile.text || parsedText,
        markdown: source.uploadedFile.markdown || parsedText,
        dataBase64: source.uploadedFile.dataBase64 || ""
      };
    }
    return source;
  }

  function summarizeSourceText(text) {
    return cleanText(String(text || ""))
      .replace(/^#+\s*Page\s+\d+[^\n]*\n?/gim, "")
      .replace(/^#+\s*/gm, "")
      .slice(0, 180);
  }

  function cleanDraftSources(sources) {
    const before = JSON.stringify(sources || []);
    for (const source of sources || []) {
      if (source.summary) source.summary = cleanPublicPageText(source.summary).slice(0, 300);
      if (source.parsedText) source.parsedText = cleanPublicPageText(source.parsedText);
      if (source.extractedMarkdown) source.extractedMarkdown = cleanPublicPageText(source.extractedMarkdown);
      for (const page of source.publicPages || []) {
        if (page.rawText) page.rawText = cleanPublicPageText(page.rawText);
        if (page.rawMarkdown) page.rawMarkdown = cleanPublicPageText(page.rawMarkdown);
        if (page.text) page.text = cleanPublicPageText(page.text);
        if (page.markdown) page.markdown = cleanPublicPageText(page.markdown);
        if (String(page.rawText || "").trim().length < minParsedTextLength && page.searchSummary) page.rawText = "";
      }
      const hasUsablePage = (source.publicPages || []).some((page) => String(page.rawText || page.rawMarkdown || "").trim().length >= minParsedTextLength);
      const hasUsableText = String(source.parsedText || source.extractedMarkdown || source.summary || "").trim().length >= minParsedTextLength;
      if (source.requireSourceVerification && (hasUsablePage || hasUsableText)) delete source.requireSourceVerification;
      if (!["人工确认通过", "人工审核通过"].includes(source.verified)) source.verified = "已自动清洗，待更新确认";
    }
    const after = JSON.stringify(sources || []);
    return { changed: before !== after };
  }

  return {
    normalizeRegenerateSource,
    summarizeSourceText,
    cleanDraftSources,
    hasPendingUploadedFile,
    firstSourceUrl,
    detectCompanyMismatch
  };
}

function hasPendingUploadedFile(source) {
  return Boolean(source?.pendingExtraction && (source?.uploadedFile?.dataBase64 || source?.uploadedFile?.stagedPath || source?.stagedPath));
}

function firstSourceUrl(source = {}) {
  const direct = String(source.path || "").trim();
  if (/^https?:\/\//i.test(direct)) return direct;
  const page = (source.publicPages || []).find((item) => /^https?:\/\//i.test(String(item?.url || "").trim()));
  return String(page?.url || "").trim();
}

function detectCompanyMismatch(text, entry) {
  if (entry?.type !== "公司") return "";
  const title = String(entry.title || "").trim();
  const body = String(text || "");
  if (!title || documentMatchesEntryCompany(body, entry)) return "";
  const head = body.slice(0, 12000);
  const candidates = Array.from(new Set([
    ...head.matchAll(/([\u4e00-\u9fa5A-Za-z0-9（）()·\-\s]{2,50}(?:股份有限公司|有限责任公司|有限公司))/g)
  ].map((match) => normalizeCompanyNameCandidate(match[1]))))
    .filter((name) => name && !companyNamesEquivalentOrNested(name, entry))
    .filter((name) => !/香港聯合交易所有限公司|香港交易及結算有限公司|香港中央結算有限公司|證券及期貨事務監察委員會/.test(name));
  const detected = candidates.find((name) => name.length >= 4);
  if (!detected) return "";
  return `上传文件疑似属于「${detected}」，不是当前条目「${title}」，已停止合并以避免污染条目。`;
}

function normalizeCompanyNameCandidate(value) {
  return String(value || "")
    .replace(/\s+/g, "")
    .replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, "")
    .replace(/[，。；：、,.()[\]【】]+$/, "")
    .trim();
}

module.exports = { createEntryWorkflowSourceUtils };
