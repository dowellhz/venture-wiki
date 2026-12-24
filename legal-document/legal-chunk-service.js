"use strict";

function buildLegalChunks({ file = {}, text = "", maxChars = 1200 } = {}) {
  const jurisdiction = normalizeLegalJurisdiction(file.jurisdiction);
  const lines = normalizeExtractedText(text).split("\n");
  const chunks = [];
  let buffer = [];
  let startLine = 1;
  let length = 0;
  let currentContext = createEmptyContext();
  let bufferContext = createEmptyContext();

  const flush = (endLine) => {
    const chunkText = buffer.join("\n").trim();
    if (!chunkText) return;
    chunks.push({
      text: chunkText,
      quote: quoteFromText(chunkText),
      jurisdiction,
      sectionPath: bufferContext.sectionPath,
      sectionTitle: bufferContext.sectionTitle,
      sectionNumber: bufferContext.sectionNumber,
      heading: bufferContext.heading,
      pageNumber: bufferContext.pageNumber || 0,
      locator: {
        type: "line-range",
        fileId: file.id,
        lineStart: startLine,
        lineEnd: endLine,
        highlightText: bufferContext.sectionNumber || bufferContext.sectionTitle || bufferContext.heading || ""
      }
    });
    buffer = [];
    length = 0;
  };

  lines.forEach((line, index) => {
    const lineNumber = index + 1;
    const nextContext = updateContextForLine(currentContext, line, jurisdiction);
    const isBoundary = isLegalBoundaryLine(line, jurisdiction);
    if (buffer.length && (isBoundary || length + line.length > maxChars)) flush(lineNumber - 1);
    currentContext = nextContext;
    if (!buffer.length) {
      startLine = lineNumber;
      bufferContext = currentContext;
    }
    buffer.push(line);
    length += line.length + 1;
  });
  flush(lines.length || 1);
  return chunks;
}

function normalizeExtractedText(value = "") {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u0000/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n");
}

function isLegalBoundaryLine(line = "", jurisdiction = "") {
  const text = String(line || "").trim();
  if (!text) return false;
  if (/^#{1,6}\s/.test(text)) return true;
  if (jurisdiction === "us" && isUsLegalHeading(text)) return true;
  if (jurisdiction === "cn" && isCnLegalHeading(text)) return true;
  return /^(?:[一二三四五六七八九十]+、|\d+(?:\.\d+)*[、.．\s])/.test(text);
}

function updateContextForLine(context = createEmptyContext(), line = "", jurisdiction = "") {
  const text = String(line || "").trim();
  const next = cloneContext(context);
  const page = detectPageNumber(text);
  if (page) next.pageNumber = page;
  const heading = jurisdiction === "us" ? parseUsHeading(text) : parseCnHeading(text);
  if (!heading) return next;
  if (heading.level === "article" || heading.level === "section") {
    next.sectionNumber = heading.number || "";
    next.sectionTitle = heading.title || heading.raw;
  } else {
    next.sectionNumber = "";
    next.sectionTitle = heading.title || heading.raw;
  }
  next.heading = heading.raw;
  next.sectionPath = upsertSectionPath(next.sectionPath, heading);
  return next;
}

function parseCnHeading(text = "") {
  const chapter = text.match(/^(第[一二三四五六七八九十百千万\d]+章)\s*(.*)$/);
  if (chapter) return { level: "chapter", number: chapter[1], title: chapter[2] || chapter[1], raw: text };
  const section = text.match(/^(第[一二三四五六七八九十百千万\d]+节)\s*(.*)$/);
  if (section) return { level: "section-group", number: section[1], title: section[2] || section[1], raw: text };
  const article = text.match(/^(第[一二三四五六七八九十百千万\d]+条)\s*(.*)$/);
  if (article) return { level: "article", number: article[1], title: article[2] || article[1], raw: text };
  return null;
}

function parseUsHeading(text = "") {
  const title = text.match(/^(Title\s+\d+[^\n]*)$/i);
  if (title) return { level: "title", number: title[1], title: title[1], raw: text };
  const part = text.match(/^(?:PART|Part)\s+([0-9A-Z.-]+)[\s\-—:]+(.+)$/);
  if (part) return { level: "part", number: `Part ${part[1]}`, title: part[2], raw: text };
  const subpart = text.match(/^(Subpart\s+[A-Z0-9]+)[\s\-—:]+(.+)$/i);
  if (subpart) return { level: "subpart", number: subpart[1], title: subpart[2], raw: text };
  const section = text.match(/^(?:§|Sec\.?|Section)\s*([0-9]+(?:\.[0-9]+)*)(?:[.\s\-—:]+(.+))?$/i);
  if (section) return { level: "section", number: `§ ${section[1]}`, title: section[2] || `§ ${section[1]}`, raw: text };
  return null;
}

function isCnLegalHeading(text = "") {
  return Boolean(parseCnHeading(text));
}

function isUsLegalHeading(text = "") {
  return Boolean(parseUsHeading(text));
}

function upsertSectionPath(path = [], heading = {}) {
  const order = { title: 1, part: 2, subpart: 3, "section-group": 3, chapter: 2, section: 4, article: 4 };
  const levelOrder = order[heading.level] || 5;
  const kept = path.filter((item) => (order[item.level] || 5) < levelOrder);
  return [
    ...kept,
    {
      level: heading.level,
      number: heading.number || "",
      title: heading.title || heading.raw || "",
      raw: heading.raw || ""
    }
  ];
}

function detectPageNumber(text = "") {
  const match = text.match(/^(?:#+\s*)?Page\s+(\d+)\b/i);
  return match ? Number.parseInt(match[1], 10) || 0 : 0;
}

function quoteFromText(text = "") {
  const compact = String(text || "").replace(/\s+/g, " ").trim();
  return compact.length > 220 ? `${compact.slice(0, 217)}...` : compact;
}

function createEmptyContext() {
  return {
    sectionPath: [],
    sectionTitle: "",
    sectionNumber: "",
    heading: "",
    pageNumber: 0
  };
}

function cloneContext(context = {}) {
  return {
    sectionPath: Array.isArray(context.sectionPath) ? context.sectionPath.map((item) => ({ ...item })) : [],
    sectionTitle: context.sectionTitle || "",
    sectionNumber: context.sectionNumber || "",
    heading: context.heading || "",
    pageNumber: Number(context.pageNumber || 0)
  };
}

function normalizeLegalJurisdiction(value = "") {
  const text = String(value || "").trim().toLowerCase();
  if (["us", "usa", "united_states", "united-states", "america", "美国", "美国法律"].includes(text)) return "us";
  if (["cn", "china", "prc", "中国", "中国法律", "中华人民共和国"].includes(text)) return "cn";
  return "cn";
}

module.exports = {
  buildLegalChunks,
  normalizeExtractedText,
  isLegalBoundaryLine,
  normalizeLegalJurisdiction
};
