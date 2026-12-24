"use strict";

const {
  PAPER_INTERPRETATION_CONTRACT_VERSION,
  PAPER_ANALYSIS_SECTIONS,
  buildPaperInterpretationPromptRules
} = require("./paper-interpretation-contract.js");
const { buildPaperInterpretationSnapshot } = require("./paper-interpretation-snapshot.js");
const {
  appendReportReferenceSectionFromSources
} = require("../shared/report-reference-section-service.js");
const {
  normalizeReportForStorage
} = require("../shared/markdown-report-normalization-service.js");
const { clipText, hashText, normalizeText, nowIso, singleLine } = require("./paper-utils.js");
const { selectEvidencePages } = require("./paper-evidence-page-selector.js");
const {
  ensurePaperAnalysisStructure,
  normalizePaperAnalysisHeadings
} = require("./paper-analysis-structure-service.js");

function buildPaperAnalysisPrompt({
  industryTitle = "",
  paperMetadata = {},
  parsedPaper = {},
  citationStatus = "",
  userFocus = ""
} = {}) {
  const metadata = normalizeDisplayMetadata(paperMetadata);
  const evidencePages = selectEvidencePages(parsedPaper.pages || []);
  const industryContext = singleLine(industryTitle);
  return [
    industryContext
      ? `请对论文「${metadata.title || "未命名论文"}」做面向非技术人员的中文论文解读，参考行业上下文是「${industryContext}」。`
      : `请对论文「${metadata.title || "未命名论文"}」做面向非技术人员的中文论文解读。`,
    "",
    "输出必须是 Markdown，只包含报告正文，不要输出过程说明。",
    "",
    "必须包含以下一级标题，标题文本必须完全一致：",
    ...PAPER_ANALYSIS_SECTIONS.map((section) => `# ${section}`),
    "# 参考来源",
    "",
    "强制要求：",
    "- 总长度控制在 3200-5600 个中文字符；每个栏目优先使用短段落或要点，证据矩阵除外，避免长摘录和重复背景。",
    "- 语气像一位懂技术的同事当面解释：直接、平实、有例子，不写成论文评审、尽调问卷或研究任务书；「30秒结论」第一段必须直接回答论文做了什么、最重要的新意和普通读者为什么要关心，不能用清单、写作说明或空泛背景开场。",
    "- 面向具备产品或技术判断需求的读者：先讲清问题和机制，再说明证据边界；允许使用必要术语、公式和定理，但必须立刻解释它们保证了什么以及依赖哪些前提。",
    ...buildPaperInterpretationPromptRules().map((rule) => `- ${rule}`),
    "- 明确区分论文原文、外部资料和本报告推断，但用自然句子表达，不要给每段加同样的分类标签。",
    "- 每个关键结论尽量给出 PDF 页码、原文片段或外部 URL。",
    "- 引用数暂未获取时，必须写「引用数：暂未获取」，不能编造。",
    "- 可信度必须结合论文类型分析：形式化论文检查假设与系统边界，实证论文检查样本、数据、baseline 和统计设计，系统论文检查实现版本、性能数据和案例代表性。",
    "- 工程或商业化相关时给出阶段判断：概念验证、实验室验证、小规模真实场景验证、可工程化、接近产业应用或不确定；纯理论工作没有直接商业化证据时明确写不适用。",
    "- 参考来源必须列出 PDF 来源、论文外部链接、引用数据来源等可核验来源；没有 URL 的来源写入 # 待核验参考。",
    "",
    userFocus ? `用户关注角度：${singleLine(userFocus)}` : "",
    "",
    "论文元数据：",
    JSON.stringify({
      title: metadata.title,
      authors: metadata.authors,
      institutions: metadata.institutions,
      publicationYear: metadata.publicationYear,
      doi: metadata.doi,
      arxivId: metadata.arxivId,
      venue: metadata.venue,
      citationCount: metadata.citationCount || "暂未获取",
      citationSource: metadata.citationSource || citationStatus || "暂未获取",
      externalUrl: metadata.externalUrl
    }, null, 2),
    "",
    metadata.abstract ? `论文摘要：\n${metadata.abstract}` : "",
    "",
    "论文页码片段：",
    evidencePages.map((page) => `Page ${page.page}\n${clipText(page.text, 1800)}`).join("\n\n---\n\n")
  ].filter(Boolean).join("\n");
}

function buildPaperAnalysisRepairPrompt({
  paperMetadata = {},
  parsedPaper = {},
  draftReport = "",
  quality = {}
} = {}) {
  const metadata = normalizeDisplayMetadata(paperMetadata);
  const evidencePages = selectEvidencePages(parsedPaper.pages || []);
  return [
    `请把下面这份论文解读报告重写为固定栏目版本，论文是「${metadata.title || "未命名论文"}」。`,
    "",
    "输出必须是 Markdown，只包含修复后的报告正文，不要解释你做了什么。",
    "",
    "必须包含以下一级标题，标题文本必须完全一致，不能编号，不能使用二级标题代替：",
    ...PAPER_ANALYSIS_SECTIONS.map((section) => `# ${section}`),
    "# 参考来源",
    "",
    "修复要求：",
    "- 输出总长度控制在 3200-5600 个中文字符；只修复结构、证据分级和缺失要点，不要无依据扩写。",
    "- 把全文改成一位懂技术的同事向非本领域读者解释的语气，不写成论文评审、尽调问卷或研究任务书；删除研究计划、问题清单、撰写指引、报告契约、评分标准、覆盖检查、待办事项和其他元说明。",
    "- 「30秒结论」第一段直接回答论文做了什么、核心新意和为什么值得关心；术语第一次出现时马上用白话或例子解释。",
    "- 尽量复用原报告已有的论文事实和判断，但必须拆分到对应栏目；缺失栏目需要基于论文页码片段补齐。",
    ...buildPaperInterpretationPromptRules().map((rule) => `- ${rule}`),
    "- 不要把不适用于该论文类型的项目写成缺失信息；例如形式化论文不强制要求训练流程，系统论文也不一定有消融实验。",
    "- 明确区分论文原文、外部资料和本报告推断，但用自然句子表达，不要逐段机械贴标签。",
    "- 每个关键结论尽量给出 PDF 页码、原文片段或外部 URL。",
    "- 引用数暂未获取时，必须写「引用数：暂未获取」，不能编造。",
    "- 不要保留原报告中的错误 DOI 或与 arXiv ID 不一致的外部记录。",
    "",
    quality?.missingSections?.length ? `当前缺失栏目：${quality.missingSections.join("、")}` : "",
    quality?.missingTechnicalAspects?.length ? `当前技术分析缺失要素：${quality.missingTechnicalAspects.join("、")}` : "",
    quality?.reason ? `当前质量问题：${quality.reason}` : "",
    "",
    "论文元数据：",
    JSON.stringify({
      title: metadata.title,
      authors: metadata.authors,
      institutions: metadata.institutions,
      publicationYear: metadata.publicationYear,
      doi: metadata.doi,
      arxivId: metadata.arxivId,
      venue: metadata.venue,
      citationCount: metadata.citationCount || "暂未获取",
      citationSource: metadata.citationSource || "暂未获取",
      externalUrl: metadata.externalUrl
    }, null, 2),
    "",
    "论文页码片段：",
    evidencePages.map((page) => `Page ${page.page}\n${clipText(page.text, 1200)}`).join("\n\n---\n\n"),
    "",
    "需要修复的原报告：",
    clipText(draftReport, 12000)
  ].filter(Boolean).join("\n");
}

function buildPaperAnalysisEntry({
  industryEntry = {},
  paper = {},
  source = {},
  metadata = {},
  analysisMarkdown = "",
  generation = {},
  quality = {},
  now = () => new Date().toISOString()
} = {}) {
  const timestamp = nowIso(now);
  const title = buildEntryTitle(metadata, industryEntry);
  const entryId = paper.finalEntryId || `paper_analysis_${hashText(`${title}:${timestamp}`, "entry")}`;
  const report = normalizePaperAnalysisReport(analysisMarkdown, metadata, source);
  const interpretation = buildPaperInterpretationSnapshot(report);
  const engine = singleLine(generation.engine) || "local_open_deep_research";
  const model = singleLine(generation.model);
  const sourceType = engine === "configured_text_model" ? "AI 文本模型" : "Open Deep Research";
  return {
    id: entryId,
    title,
    name: title,
    type: "行业",
    status: "已发布",
    renderMode: "markdown",
    companyIntro: report,
    summary: buildSummary(metadata),
    sourceType,
    channel: "论文解读",
    path: `paper-analysis://industry/${encodeURIComponent(metadata.doi || metadata.arxivId || title)}`,
    originalPath: source.originalUrl || source.resolvedUrl || "",
    syncedAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
    researchTemplate: "paper_analysis",
    industryReportId: `industry_report_${entryId}`,
    publicPages: buildPublicPages(source, metadata),
    researchPlan: {
      engine,
      model,
      template: "paper_analysis",
      templateLabel: "论文解读",
      renderMode: "markdown",
      paperId: paper.id || "",
      industryEntryId: industryEntry.id || "",
      sections: PAPER_ANALYSIS_SECTIONS,
      interpretationContractVersion: PAPER_INTERPRETATION_CONTRACT_VERSION,
      quality,
      paperMetadata: normalizeDisplayMetadata(metadata)
    },
    sections: {},
    data: {
      contentType: "paper_analysis",
      industryEntryId: industryEntry.id || "",
      paperId: paper.id || "",
      paperMetadata: normalizeDisplayMetadata(metadata),
      interpretationContractVersion: PAPER_INTERPRETATION_CONTRACT_VERSION,
      interpretation
    }
  };
}

function buildPaperAnalysisDraft({
  industryEntry = {},
  paper = {},
  source = {},
  metadata = {},
  analysisMarkdown = "",
  generation = {},
  quality = {},
  now = () => new Date().toISOString(),
  id = (prefix) => `${prefix}_${Date.now().toString(36)}`,
  sourceId = ""
} = {}) {
  const entry = buildPaperAnalysisEntry({
    industryEntry,
    paper,
    source,
    metadata,
    analysisMarkdown,
    generation,
    quality,
    now
  });
  const draftId = paper.data?.draftId || id("draft");
  return {
    ...entry,
    id: draftId,
    status: "草稿",
    sourceIds: sourceId ? [sourceId] : [],
    tags: ["行业", "论文解读", entry.sourceType, "AI 草稿"],
    confidence: "论文解读草稿",
    data: {
      ...(entry.data || {}),
      draftId,
      finalEntryCandidateId: entry.id
    },
    researchPlan: {
      ...(entry.researchPlan || {}),
      draftId,
      finalEntryCandidateId: entry.id
    }
  };
}

function buildPaperAnalysisSourceRecord({
  paper = {},
  source = {},
  metadata = {},
  parsedPaper = {},
  analysisMarkdown = "",
  generation = {},
  now = () => new Date().toISOString(),
  id = (prefix) => `${prefix}_${Date.now().toString(36)}`
} = {}) {
  const sourceId = id("source");
  const title = singleLine(metadata.title || paper.title || source.filename || "论文 PDF");
  const engine = singleLine(generation.engine) || "local_open_deep_research";
  const sourceType = engine === "configured_text_model" ? "AI 文本模型" : "Open Deep Research";
  const parsedText = [
    "论文元数据：",
    JSON.stringify(normalizeDisplayMetadata(metadata), null, 2),
    "",
    "论文正文：",
    normalizeText(parsedPaper.text),
    "",
    "论文解读：",
    normalizeText(analysisMarkdown)
  ].join("\n").trim();
  const interpretation = buildPaperInterpretationSnapshot(
    ensurePaperAnalysisStructure(analysisMarkdown, metadata, source)
  );
  return {
    id: sourceId,
    title,
    type: sourceType,
    sourceType,
    channel: "论文解读",
    uploader: paper.data?.submitter || "",
    path: source.resolvedUrl || source.originalUrl || source.pdfRef || "",
    originalPath: source.originalUrl || "",
    parsedText,
    text: parsedText,
    publicPages: buildPublicPages(source, metadata).map((page) => ({ ...page, rawText: page.rawText || "" })),
    verified: "论文解读来源",
    usedBy: [],
    data: {
      contentType: "paper_analysis",
      generation: {
        engine,
        model: singleLine(generation.model)
      },
      paperId: paper.id || "",
      pdfRef: source.pdfRef || source.stagedPath || "",
      pageCount: parsedPaper.pageCount || parsedPaper.pages?.length || null,
      paperMetadata: normalizeDisplayMetadata(metadata),
      interpretationContractVersion: PAPER_INTERPRETATION_CONTRACT_VERSION,
      interpretation
    },
    createdAt: nowIso(now),
    updatedAt: nowIso(now)
  };
}

function buildPaperAnalysisPipelineItem({
  draft = {},
  paper = {},
  now = () => new Date().toISOString(),
  id = (prefix) => `${prefix}_${Date.now().toString(36)}`
} = {}) {
  return {
    id: id("pipe"),
    title: draft.title || paper.title || "论文解读",
    channel: "论文解读",
    status: "待审核",
    stepsDone: 6,
    totalSteps: 7,
    draftId: draft.id || "",
    paperId: paper.id || "",
    createdAt: nowIso(now),
    updatedAt: nowIso(now)
  };
}

function normalizePaperAnalysisReport(markdown, metadata = {}, source = {}) {
  const text = normalizeReportForStorage(
    repairPaperAnalysisReferences(ensurePaperAnalysisStructure(markdown, metadata, source), metadata, source),
    { selectFinalBody: false }
  ).trim();
  const lines = [];
  lines.push(`> 类型：论文解读`);
  if (metadata.title) lines.push(`> 论文：${metadata.title}`);
  if (metadata.authors?.length) lines.push(`> 作者：${metadata.authors.slice(0, 8).join("、")}`);
  if (metadata.publicationYear) lines.push(`> 年份：${metadata.publicationYear}`);
  if (metadata.doi) lines.push(`> DOI：${metadata.doi}`);
  if (metadata.arxivId) lines.push(`> arXiv：${metadata.arxivId}`);
  lines.push(`> 引用数：${metadata.citationCount ? `${metadata.citationCount}（${metadata.citationSource || "来源未标注"}）` : "暂未获取"}`);
  if (source.originalUrl || source.resolvedUrl) lines.push(`> 来源：${source.resolvedUrl || source.originalUrl}`);
  return `${lines.join("\n")}\n\n${text}`.trim();
}

function repairPaperAnalysisReferences(markdown, metadata = {}, source = {}, extraSources = []) {
  const text = ensurePaperAnalysisStructure(markdown, metadata, source);
  const sources = buildPaperReferenceSources(metadata, source, extraSources);
  const hadPendingReferenceSection = hasTopLevelPendingReferenceSection(text);
  const hasFormalSource = sources.some((item) => /^https?:\/\//i.test(String(item?.url || "")));
  const repaired = appendReportReferenceSectionFromSources(text, sources);
  if (hadPendingReferenceSection || !hasFormalSource) return repaired;
  return removeTopLevelPendingReferenceSection(repaired);
}

function buildPaperReferenceSources(metadata = {}, source = {}, extraSources = []) {
  const arxivId = singleLine(metadata.arxivId);
  const doi = singleLine(metadata.doi);
  const candidates = [
    source.originalUrl ? { title: "论文提交 URL", url: source.originalUrl } : null,
    source.resolvedUrl && source.resolvedUrl !== source.originalUrl ? { title: "论文 PDF URL", url: source.resolvedUrl } : null,
    metadata.externalUrl ? { title: "论文外部记录", url: metadata.externalUrl } : null,
    doi ? { title: "DOI", url: doiUrl(doi) } : null,
    arxivId ? { title: "arXiv 论文记录", url: `https://arxiv.org/abs/${arxivId}` } : null,
    arxivId ? { title: "arXiv PDF", url: `https://export.arxiv.org/pdf/${arxivId.replace(/v\d+$/i, "")}` } : null,
    ...normalizeExtraReferenceSources(extraSources)
  ];
  return candidates.filter(Boolean);
}

function normalizeExtraReferenceSources(sources = []) {
  if (!Array.isArray(sources)) return [];
  return sources.map((source) => {
    if (!source || typeof source !== "object") return source;
    return {
      title: source.title || source.name || source.url || source.link || "",
      url: source.url || source.href || source.link || "",
      searchSummary: source.searchSummary || source.summary || source.snippet || ""
    };
  });
}

function doiUrl(doi) {
  const value = singleLine(doi).replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
  return value ? `https://doi.org/${value}` : "";
}

function hasTopLevelPendingReferenceSection(markdown) {
  return /^#\s*(?:待核验参考|待核验来源|待验证参考|待验证来源)\s*$/m.test(String(markdown || ""));
}

function removeTopLevelPendingReferenceSection(markdown) {
  const lines = String(markdown || "").split(/\n/);
  const result = [];
  let skipping = false;
  for (const line of lines) {
    const heading = line.trim().match(/^(#{1,6})\s*(.+?)\s*$/);
    if (heading && heading[1].length === 1 && /^(?:待核验参考|待核验来源|待验证参考|待验证来源)$/u.test(heading[2])) {
      skipping = true;
      continue;
    }
    if (skipping && heading && heading[1].length === 1) {
      skipping = false;
    }
    if (!skipping) result.push(line);
  }
  return result.join("\n").replace(/\n{3,}$/g, "\n\n").trim();
}

function buildEntryTitle(metadata = {}) {
  const paperTitle = singleLine(metadata.title || "未命名论文");
  return paperTitle;
}

function buildSummary(metadata = {}) {
  const title = singleLine(metadata.title || "该论文");
  const citation = metadata.citationCount ? `引用数 ${metadata.citationCount}` : "引用数暂未获取";
  return `${title} 的非技术读者论文解读，${citation}。`;
}

function buildPublicPages(source = {}, metadata = {}) {
  return [
    source.originalUrl ? { title: "论文提交 URL", url: source.originalUrl } : null,
    source.resolvedUrl && source.resolvedUrl !== source.originalUrl ? { title: "论文 PDF URL", url: source.resolvedUrl } : null,
    metadata.externalUrl ? { title: "论文外部记录", url: metadata.externalUrl } : null,
    metadata.doi ? { title: "DOI", url: doiUrl(metadata.doi) } : null,
    metadata.arxivId ? { title: "arXiv 论文记录", url: `https://arxiv.org/abs/${singleLine(metadata.arxivId)}` } : null
  ].filter(Boolean);
}

function normalizeDisplayMetadata(metadata = {}) {
  return {
    title: singleLine(metadata.title),
    authors: Array.isArray(metadata.authors) ? metadata.authors.map(singleLine).filter(Boolean) : [],
    institutions: Array.isArray(metadata.institutions) ? metadata.institutions.map(singleLine).filter(Boolean) : [],
    publicationYear: singleLine(metadata.publicationYear),
    abstract: normalizeText(metadata.abstract),
    doi: singleLine(metadata.doi),
    arxivId: singleLine(metadata.arxivId),
    venue: singleLine(metadata.venue),
    citationCount: Number(metadata.citationCount || 0) || 0,
    citationSource: singleLine(metadata.citationSource),
    externalUrl: singleLine(metadata.externalUrl)
  };
}

module.exports = {
  buildPaperAnalysisPrompt,
  buildPaperAnalysisRepairPrompt,
  buildPaperAnalysisEntry,
  buildPaperAnalysisDraft,
  buildPaperAnalysisSourceRecord,
  buildPaperAnalysisPipelineItem,
  normalizePaperAnalysisReport,
  normalizePaperAnalysisHeadings,
  ensurePaperAnalysisStructure,
  repairPaperAnalysisReferences,
  buildPaperReferenceSources,
  buildEntryTitle,
  selectEvidencePages
};
