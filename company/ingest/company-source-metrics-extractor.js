function extractCompanySourceFacts(text) {
  const normalized = normalizeMetricText(text);
  return {
    cumulativeFinancing: extractMetricBeforeLabel(normalized, /Cumulative financing amount/i) || extractChineseCumulativeFinancing(normalized),
    manufacturingSite: extractMetricBeforeLabel(normalized, /Manufacturing site/i),
    rdCenter: extractMetricBeforeLabel(normalized, /R&D Center/i) || extractMetricBeforeLabel(normalized, /R\s*&\s*D\s*Center/i),
    patents: extractMetricBeforeLabel(normalized, /Granted invention patents/i)
  };
}

function isMissingCompanySectionValue(value, normalizer = {}) {
  const text = String(value || "").trim();
  if (!text) return true;
  if (normalizer.isMissingInfo?.(text)) return true;
  return /^当前来源未找到/.test(text) || /需补充材料或人工核验/.test(text) || /^无具体(?:财务|经营|融资)?指标?披露/.test(text);
}

function normalizeMetricText(text) {
  return String(text || "")
    .replace(/[_*`]/g, "")
    .replace(/&nbsp;|\u00a0/gi, " ")
    .replace(/Million\s*RMB/gi, "Million RMB")
    .replace(/([0-9])\s*\+\s*/g, "$1+ ")
    .replace(/[ \t]+/g, " ")
    .replace(/\r/g, "\n")
    .trim();
}

function extractMetricBeforeLabel(text, labelPattern) {
  const lines = String(text || "")
    .split(/\n+/)
    .map((line) => line.replace(/^[-\s/]+/, "").trim())
    .filter(Boolean);
  for (let index = 0; index < lines.length; index += 1) {
    if (!labelPattern.test(lines[index])) continue;
    const previous = lines[index - 1] || "";
    const inline = lines[index].replace(labelPattern, "").trim();
    const value = normalizeMetricValue(previous || inline);
    if (value) return value;
  }
  const inlinePattern = new RegExp(`([0-9][0-9.,+\\s]*(?:㎡|m2|sqm|Million\\s*RMB|RMB|万元|亿元|项|件)?)\\s+${labelPattern.source}`, "i");
  const match = String(text || "").match(inlinePattern);
  return normalizeMetricValue(match?.[1] || "");
}

function extractChineseCumulativeFinancing(text) {
  const match = String(text || "").match(/(?:累计|累积)[^。；;\n]{0,12}融资(?:金额|额)?[^0-9一二三四五六七八九十百千万亿]{0,8}([0-9][0-9.,+]*\s*(?:亿元|亿|万元|Million\s*RMB|RMB))/i);
  return normalizeMetricValue(match?.[1] || "");
}

function normalizeMetricValue(value) {
  return String(value || "")
    .replace(/[_*`]/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+(㎡|项|件|亿元|万元)$/g, "$1")
    .trim()
    .replace(/^[-/]+\s*/, "");
}

function formatSourceOperatingMetrics(facts = {}) {
  const parts = [];
  if (facts.cumulativeFinancing) parts.push(`累计融资金额${facts.cumulativeFinancing}`);
  if (facts.manufacturingSite) parts.push(`生产基地${facts.manufacturingSite}`);
  if (facts.rdCenter) parts.push(`研发中心${facts.rdCenter}`);
  if (facts.patents) parts.push(`授权发明专利${/\D/.test(facts.patents) ? facts.patents : `${facts.patents}项`}`);
  return parts.length ? `官网/公开资料披露：${parts.join("，")}。` : "";
}

function collectCompanyIntroDataText(value) {
  if (!value || typeof value !== "object") return "";
  const parts = [];
  const visit = (item) => {
    if (!item) return;
    if (typeof item === "string" || typeof item === "number") {
      parts.push(String(item));
      return;
    }
    if (Array.isArray(item)) {
      item.forEach(visit);
      return;
    }
    if (typeof item === "object") Object.values(item).forEach(visit);
  };
  visit(value);
  return parts.join("\n");
}

function extractSentencesByPattern(text, pattern) {
  const seen = new Set();
  return String(text || "")
    .split(/(?<=[。！？!?；;])|\n+/)
    .map((item) => item.replace(/\s+/g, " ").trim())
    .filter((item) => item.length >= 8 && pattern.test(item))
    .filter((item) => {
      const key = item.replace(/\s+/g, "");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 4);
}

module.exports = {
  extractCompanySourceFacts,
  isMissingCompanySectionValue,
  normalizeMetricText,
  extractMetricBeforeLabel,
  extractChineseCumulativeFinancing,
  normalizeMetricValue,
  formatSourceOperatingMetrics,
  collectCompanyIntroDataText,
  extractSentencesByPattern
};
