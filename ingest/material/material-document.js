const TRUST_PRIORITY = {
  upload: 30,
  generated: 25,
  existing: 20,
  public: 10,
  unknown: 0
};

function createMaterialDocument(input = {}) {
  const kind = normalizeKind(input.kind || input.name || input.sourceKind || input.trustPriority);
  const markdown = normalizeMarkdown(input.markdown ?? input.text ?? input.rawText ?? "");
  const name = String(input.name || defaultDocumentName(kind, input.index)).trim();
  return {
    id: input.id || "",
    sourceId: input.sourceId || "",
    companyName: String(input.companyName || "").trim(),
    title: String(input.title || input.name || "").trim(),
    kind,
    trustPriority: input.trustPriority || kind,
    trustScore: trustScoreForKind(kind),
    sourceType: input.sourceType || "",
    uri: input.uri || input.url || "",
    archivePath: input.archivePath || "",
    markdownPath: input.markdownPath || "",
    name,
    markdown,
    metadata: { ...(input.metadata || {}), name, kind }
  };
}

function createMaterialDocumentsFromIngest({
  source,
  material,
  companyName,
  cleanedText,
  archivePath,
  normalizeWikiText,
  cleanPublicPageText
}) {
  const normalize = typeof normalizeWikiText === "function"
    ? (text) => normalizeWikiText(text, { keepParagraphs: true }).trim()
    : (text) => String(text || "").trim();
  const clean = typeof cleanPublicPageText === "function"
    ? (text) => cleanPublicPageText(normalize(text)).trim()
    : normalize;
  const base = {
    sourceId: source.id,
    companyName,
    title: source.title,
    sourceType: source.type,
    archivePath,
    metadata: {
      sourceTitle: source.title,
      sourcePath: source.path,
      originalPath: source.originalPath || ""
    }
  };
  const documents = [];
  const uploaded = clean(material.text || "");
  if (uploaded) {
    documents.push(createMaterialDocument({
      ...base,
      kind: "upload",
      name: "uploaded.md",
      uri: material.originalPath || material.path || "",
      markdownPath: archivePath ? `${archivePath}/uploaded.md` : "",
      markdown: uploaded
    }));
  }
  const cleaned = clean(cleanedText || "");
  if (isUsefulCleanedDocument(cleaned, { title: source.title, companyName, uploaded })) {
    documents.push(createMaterialDocument({
      ...base,
      kind: "generated",
      name: "cleaned.md",
      markdownPath: archivePath ? `${archivePath}/cleaned.md` : "",
      markdown: cleaned
    }));
  }
  for (const [index, page] of (material.publicPages || []).entries()) {
    const markdown = clean([
      page.title ? `# ${page.title}` : "# 未命名网页",
      page.url ? `URL: ${page.url}` : "",
      page.extractionEngine ? `Extractor: ${page.extractionEngine}` : "",
      page.rawMarkdown || page.rawText || page.searchSummary || page.searchSnippet || ""
    ].filter(Boolean).join("\n\n"));
    if (!markdown) continue;
    const name = `public-pages/page-${String(index + 1).padStart(2, "0")}.md`;
    documents.push(createMaterialDocument({
      ...base,
      kind: "public",
      name,
      title: page.title || source.title,
      uri: page.url || "",
      markdownPath: archivePath ? `${archivePath}/${name}` : "",
      markdown,
      metadata: { ...base.metadata, query: page.query || "", intent: page.intent || "" }
    }));
  }
  return documents.sort((a, b) => b.trustScore - a.trustScore);
}

function normalizeKind(value) {
  const text = String(value || "").toLowerCase();
  if (/upload|uploaded|员工|用户|文件|上传/.test(text)) return "upload";
  if (/existing|current|现有|当前/.test(text)) return "existing";
  if (/public|web|url|互联网|网页|搜索/.test(text)) return "public";
  if (/cleaned|generated|ai|生成|清洗/.test(text)) return "generated";
  return "unknown";
}

function trustScoreForKind(kind) {
  return TRUST_PRIORITY[normalizeKind(kind)] ?? TRUST_PRIORITY.unknown;
}

function defaultDocumentName(kind, index = 0) {
  const suffix = Number(index || 0) > 0 ? `-${index}` : "";
  return `${normalizeKind(kind) || "document"}${suffix}.md`;
}

function isUsefulCleanedDocument(text, { title = "", companyName = "", uploaded = "" } = {}) {
  const value = normalizeMarkdown(text);
  if (value.length < 80) return false;
  const compact = value.replace(/\s+/g, "");
  const titleLike = [title, companyName, `${companyName}空白入库`, `${title}空白入库`]
    .map((item) => normalizeMarkdown(item).replace(/\s+/g, ""))
    .filter(Boolean);
  if (titleLike.includes(compact)) return false;
  if (/^(?:[\u4e00-\u9fa5A-Za-z0-9 _-]{1,40})空白入库$/.test(value)) return false;
  const uploadedLength = normalizeMarkdown(uploaded).length;
  if (uploadedLength >= 800 && value.length < Math.min(300, uploadedLength * 0.05)) return false;
  return true;
}

function normalizeMarkdown(value) {
  const text = String(value || "").replace(/\r\n?/g, "\n").trim();
  return text;
}

module.exports = {
  TRUST_PRIORITY,
  createMaterialDocument,
  createMaterialDocumentsFromIngest,
  isUsefulCleanedDocument,
  normalizeKind,
  trustScoreForKind
};
