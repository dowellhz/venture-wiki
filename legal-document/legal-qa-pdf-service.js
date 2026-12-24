"use strict";
const { markupToText } = require("../shared/markup-text.js");

const {
  FONT_ERROR_MESSAGE,
  resolveFontCandidates,
  setPdfFont,
  withPdfFont
} = require("../report/public.js");
const { buildPdfDocument } = require("../report/public.js");
const { renderPageDecorations } = require("../report/public.js");
const {
  contentWidth,
  ensureSpace
} = require("../report/public.js");
const { PDF_THEME } = require("../report/public.js");
const { PDF_TYPOGRAPHY } = require("../report/public.js");

async function renderLegalQaPdf({ question = "", answer = "", citations = [], retrievalTrace = null, title = "法律问答" } = {}) {
  const fontCandidates = resolveFontCandidates();
  if (!fontCandidates.length) throw new Error(FONT_ERROR_MESSAGE);
  let lastError = null;
  for (const fontConfig of fontCandidates) {
    try {
      return await buildPdfBuffer({ question, answer, citations, retrievalTrace, title, fontConfig });
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error(FONT_ERROR_MESSAGE);
}

function buildPdfBuffer({ question = "", answer = "", citations = [], retrievalTrace = null, title = "法律问答", fontConfig = null } = {}) {
  const documentTitle = title || "法律问答";
  return buildPdfDocument({
    fontConfig,
    profile: "legal",
    title: documentTitle,
    subject: "法律问答与引用",
    render: (doc) => {
      writeTitle(doc, documentTitle);
      writeSection(doc, "问题", question || "法律问题");
      writeSection(doc, "回答", answer || "未生成回答");
      if (citations.length) writeCitationSection(doc, citations);
      if (retrievalTrace && Object.keys(retrievalTrace).length) writeTraceSection(doc, retrievalTrace);
    },
    decorate: (doc, profile) => renderPageDecorations(doc, {
      title: documentTitle,
      footerText: profile.footerText,
      firstPageHeader: profile.firstPageHeader
    })
  });
}

function writeTitle(doc, title) {
  ensureSpace(doc, 80);
  writeText(doc, title, { size: 19, bold: true, color: "#0f172a", gap: 6 });
  doc.save()
    .strokeColor("#c7d2e2")
    .lineWidth(1)
    .moveTo(doc.page.margins.left, doc.y)
    .lineTo(doc.page.width - doc.page.margins.right, doc.y)
    .stroke()
    .restore();
  doc.moveDown(1);
}

function writeSection(doc, heading, content) {
  ensureSpace(doc, 62);
  writeText(doc, heading, { size: 13, bold: true, color: "#0f172a", gap: 4 });
  for (const block of splitBlocks(content)) {
    renderBlock(doc, block);
  }
  doc.moveDown(0.55);
}

function writeCitationSection(doc, citations = []) {
  ensureSpace(doc, 56);
  writeText(doc, "引用", { size: 13, bold: true, color: "#0f172a", gap: 4 });
  citations.forEach((citation, index) => {
    const label = citation.id || `L${index + 1}`;
    const title = citation.title || citation.fileName || citation.filename || citation.fileId || "法律文件";
    const locator = citation.locator?.label || citation.locatorLabel || "";
    const quote = citation.quote ? `：${citation.quote}` : "";
    writeListItem(doc, `${label}.`, `${title}${locator ? ` ${locator}` : ""}${quote}`);
  });
  doc.moveDown(0.55);
}

function writeTraceSection(doc, trace = {}) {
  ensureSpace(doc, 52);
  writeText(doc, "检索状态", { size: 13, bold: true, color: "#0f172a", gap: 4 });
  const lines = [
    `状态：${formatTraceStatus(trace)}`,
    `文件：已索引 ${Number(trace.indexedFileCount || 0)}，待索引 ${Number(trace.pendingFileCount || 0)}，失败 ${Number(trace.failedFileCount || 0)}`,
    `检索：${trace.strategy || "未记录"}，候选块 ${Number(trace.candidateChunkCount || 0)}，命中 ${Number(trace.hitCount || 0)}`,
    `向量：${trace.vectorSearchStatus || "未记录"}，已向量化 ${Number(trace.vectorIndexedChunkCount || 0)} 块`
  ];
  lines.forEach((line) => writeListItem(doc, "•", line));
}

function renderBlock(doc, block = "") {
  const text = cleanInlineMarkdown(block);
  if (!text) {
    doc.moveDown(0.25);
    return;
  }
  const ordered = text.match(/^(\d+[.)])\s+(.+)$/);
  if (ordered) {
    writeListItem(doc, ordered[1], ordered[2]);
    return;
  }
  if (/^[-*]\s+/.test(text)) {
    writeListItem(doc, "•", text.replace(/^[-*]\s+/, ""));
    return;
  }
  writeText(doc, text, {
    size: PDF_TYPOGRAPHY.body.fontSize,
    color: "#1f2a3d",
    gap: PDF_TYPOGRAPHY.body.lineGap
  });
}

function splitBlocks(content = "") {
  return String(content || "")
    .replace(/\r/g, "")
    .split(/\n{2,}|\n(?=(?:[-*]|\d+[.)])\s+)/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function writeText(doc, text, {
  size = PDF_TYPOGRAPHY.body.fontSize,
  color = "#172033",
  bold = false,
  gap = PDF_TYPOGRAPHY.body.lineGap
} = {}) {
  const value = cleanInlineMarkdown(text);
  setPdfFont(doc, { role: bold ? "sans" : "body", bold });
  doc.fontSize(size);
  const height = doc.heightOfString(value || "-", {
    width: contentWidth(doc),
    lineGap: bold ? gap : Math.max(gap, PDF_TYPOGRAPHY.body.lineGap)
  });
  ensureSpace(doc, Math.min(140, height + 8));
  withPdfFont(doc, { role: bold ? "sans" : "body", bold }, () => {
    doc.fontSize(size).fillColor(color).text(value, {
      lineGap: bold ? gap : Math.max(gap, PDF_TYPOGRAPHY.body.lineGap),
      continued: false
    });
  });
}

function writeListItem(doc, marker, text, {
  size = PDF_TYPOGRAPHY.list.fontSize,
  color = "#1f2a3d",
  gap = PDF_TYPOGRAPHY.list.lineGap
} = {}) {
  const startX = doc.page.margins.left;
  const markerWidth = marker.length > 2 ? 28 : 18;
  const width = contentWidth(doc) - markerWidth;
  const value = cleanInlineMarkdown(text);
  setPdfFont(doc, { role: "body" });
  doc.fontSize(size);
  const height = doc.heightOfString(value || "-", {
    width,
    lineGap: Math.max(gap, PDF_TYPOGRAPHY.list.lineGap)
  });
  ensureSpace(doc, Math.min(120, height + 8));
  const y = doc.y;
  withPdfFont(doc, { role: "sans" }, () => {
    doc.fontSize(size).fillColor(PDF_THEME.colors.muted).text(marker, startX, y, {
      width: markerWidth,
      lineBreak: false
    });
  });
  withPdfFont(doc, { role: "body" }, () => {
    doc.fontSize(size).fillColor(color).text(value, startX + markerWidth, y, {
      width,
      lineGap: Math.max(gap, PDF_TYPOGRAPHY.list.lineGap)
    });
  });
  doc.y = y + height;
  doc.x = startX;
  doc.moveDown(0.22);
}

function cleanInlineMarkdown(value = "") {
  const plain = String(value || "")
    .replace(/\[CITATION:[^\]]+\]/gi, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 $2")
    .replace(/[ \t]+\n/g, "\n")
    .trim();
  return plain.includes("<") ? markupToText(plain, "") : plain;
}

function formatTraceStatus(trace = {}) {
  const labels = {
    grounded: "已引用材料",
    no_evidence: "未检索到依据",
    common_knowledge: "增加常识",
    common_knowledge_with_files: "材料+常识",
    common_knowledge_unavailable: "常识不可用",
    web_augmented: "文件+联网",
    web_no_sources: "联网无来源",
    no_index: "索引未完成"
  };
  return labels[trace.status] || trace.status || "未记录";
}

module.exports = {
  renderLegalQaPdf,
  __private: {
    cleanInlineMarkdown,
    formatTraceStatus
  }
};
