function chunkText(text, options = {}) {
  const chunkSize = options.chunkSize || 1400;
  const overlap = Math.min(options.chunkOverlap || 180, Math.floor(chunkSize / 3));
  const paragraphs = normalizeSourceGroupLines(String(text || ""))
    .split(/\n{2,}/)
    .map((item) => item.trim())
    .filter(Boolean);
  const chunks = [];
  let current = "";
  let currentPriority = "unknown";

  function pushChunk() {
    const textValue = current.trim();
    if (!textValue) return;
    chunks.push({
      id: `chunk-${chunks.length + 1}`,
      index: chunks.length,
      priority: currentPriority,
      text: textValue
    });
    current = overlap ? textValue.slice(Math.max(0, textValue.length - overlap)) : "";
  }

  for (const paragraph of paragraphs) {
    const priority = inferChunkPriority(paragraph, currentPriority);
    if (priority !== currentPriority && current.trim()) pushChunk();
    currentPriority = priority;
    const units = paragraph.length > chunkSize ? splitLongParagraph(paragraph, chunkSize) : [paragraph];
    for (const unit of units) {
      if ((current + "\n\n" + unit).trim().length > chunkSize && current.trim()) pushChunk();
      current = [current, unit].filter(Boolean).join("\n\n");
    }
  }
  pushChunk();
  return chunks;
}

function normalizeSourceGroupLines(text) {
  return String(text || "")
    .replace(/([-—]{2,}\s*来源分组[:：][\s\S]{0,180}?[-—]{2,})/g, "\n\n$1\n\n")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function inferChunkPriority(text, fallback = "unknown") {
  if (/上传资料正文|员工上传|用户上传|browser-local|pasted/i.test(text)) return "upload";
  if (/现有条目数据|当前正文快照|当前正文/i.test(text)) return "current";
  if (/互联网公开资料|互联网搜索|搜索线索|AI 生成关键词补充检索/i.test(text)) return "public";
  return fallback || "unknown";
}

function splitLongParagraph(paragraph, chunkSize) {
  const sentences = String(paragraph || "").match(/[^。！？!?；;]+[。！？!?；;]?/g) || [paragraph];
  const units = [];
  let current = "";
  for (const sentence of sentences) {
    if ((current + sentence).length > chunkSize && current) {
      units.push(current);
      current = sentence;
    } else {
      current += sentence;
    }
  }
  if (current) units.push(current);
  return units;
}

module.exports = {
  chunkText,
  normalizeSourceGroupLines,
  inferChunkPriority,
  splitLongParagraph
};
