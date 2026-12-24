"use strict";

function shortenExtractionError(message) {
  const text = String(message || "").replace(/\s+/g, " ").trim();
  if (/LibreOffice|DOCLING_LIBREOFFICE_CMD/i.test(text)) {
    return "Word 文档包含需要 LibreOffice 转换的图形元素，已尝试 fallback 解析但未获得可用正文。";
  }
  if (/Docling/i.test(text)) return "Docling 解析失败，请检查文件是否损坏，或转为 PDF/Markdown 后重试。";
  return text.slice(0, 240) || "文件解析失败";
}

module.exports = { shortenExtractionError };
