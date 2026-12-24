function buildMarkdownEntrySections(type, markdown, summary, sectionTitles = null) {
  const text = String(markdown || "").trim() || summary;
  if (["行业", "人物", "政策法规"].includes(type)) {
    const sections = extractMarkdownSectionsByHeadings(text, Array.isArray(sectionTitles) && sectionTitles.length ? sectionTitles : defaultSectionTitlesForType(type));
    return Object.keys(sections).length ? sections : (text ? { 正文: text } : {});
  }
  return { 公司简介: text };
}

function defaultSectionTitlesForType(type) {
  if (type === "行业") return ["行业定义", "行业规模", "产业链结构", "主要玩家", "市场趋势", "技术变化", "政策环境", "投资机会", "风险因素"];
  if (type === "人物") return ["人物简介", "任职经历", "关联公司", "重要事件", "访谈观点"];
  if (type === "政策法规") return ["核心内容", "适用范围", "影响分析", "执行时间", "相关主体"];
  return [];
}

function extractMarkdownSectionsByHeadings(markdown, sectionTitles = []) {
  const text = String(markdown || "").trim();
  if (!text || !sectionTitles.length) return {};
  const allowed = new Set(sectionTitles);
  const sections = {};
  const headingPattern = /^(#{1,6})\s+(.+?)\s*$/gm;
  const headings = [];
  let match;
  while ((match = headingPattern.exec(text))) {
    const title = normalizeMarkdownHeading(match[2]);
    headings.push({ title, index: match.index, bodyStart: headingPattern.lastIndex });
  }
  for (let index = 0; index < headings.length; index += 1) {
    const heading = headings[index];
    if (!allowed.has(heading.title)) continue;
    const nextPeer = headings.slice(index + 1).find((item) => allowed.has(item.title));
    const bodyEnd = nextPeer?.index ?? text.length;
    const body = text.slice(heading.bodyStart, bodyEnd).trim();
    if (body) sections[heading.title] = body;
  }
  return sections;
}

function normalizeMarkdownHeading(value) {
  return String(value || "")
    .replace(/[*_`#]/g, "")
    .replace(/[：:]\s*$/, "")
    .trim();
}

function isPolishedMarkdownTooShort(original, polished) {
  const originalText = String(original || "").trim();
  const polishedText = String(polished || "").trim();
  if (originalText.length < 2000 || !polishedText) return false;
  return polishedText.length < originalText.length * 0.7;
}

module.exports = {
  buildMarkdownEntrySections,
  defaultSectionTitlesForType,
  extractMarkdownSectionsByHeadings,
  normalizeMarkdownHeading,
  isPolishedMarkdownTooShort
};
