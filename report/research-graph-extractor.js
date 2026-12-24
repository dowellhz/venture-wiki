const {
  COMMON_ACRONYMS,
  COMMON_COMPANY_FALSE_POSITIVES,
  MAX_COMPANY_NODES,
  MAX_METRIC_NODES,
  MAX_PENDING_REFERENCES,
  MAX_STANDARD_NODES,
  MAX_TECH_NODES,
  MAX_TOPIC_NODES
} = require("./research-graph-constants.js");
const { normalizeLabels } = require("./research-graph-model.js");
const { escapeRegExp, isHttpUrl } = require("./research-graph-utils.js");

function isIndustryReportEntry(entry) {
  return entry?.type === "行业" && entry?.renderMode === "markdown";
}

function buildReportText(entry = {}) {
  return [
    entry.title,
    entry.summary,
    entry.companyIntro,
    ...Object.entries(entry.sections || {}).flatMap(([section, body]) => [`# ${section}`, body])
  ].filter(Boolean).join("\n\n");
}

function extractTopics(entry, text) {
  const labels = [
    normalizeReportTitle(entry.title),
    researchTemplateLabel(entry),
    ...Array.from(String(text || "").matchAll(/^#{1,3}\s+(.+)$/gm)).map((match) => match[1])
  ];
  return normalizeLabels(labels)
    .filter((label) => label && !/^(摘要|参考来源|待核验参考)$/u.test(label))
    .slice(0, MAX_TOPIC_NODES);
}

function extractTechnologyTerms(text) {
  const latin = Array.from(String(text || "").matchAll(/\b[A-Z][A-Z0-9+./-]{1,24}\b/g)).map((match) => match[0]);
  const chinese = Array.from(String(text || "").matchAll(/[\u4e00-\u9fa5A-Za-z0-9+.-]{2,30}(?:技术|架构|算法|模型|芯片|工艺|协议|接口|平台|系统)/g)).map((match) => match[0]);
  return normalizeLabels([...latin, ...chinese])
    .filter((label) => !COMMON_ACRONYMS.has(label.toUpperCase()))
    .slice(0, MAX_TECH_NODES);
}

function extractCompanyTerms(text) {
  const value = String(text || "");
  const candidates = [];
  for (const rawLine of value.split(/\n|。|；|;/)) {
    const line = rawLine.replace(/^#{1,6}\s*/u, "").trim();
    if (!line || isNoisyCompanyContext(line)) continue;
    const parts = line
      .split(/、|，|,|\/|及|和|与|\s+vs\.?\s+|\s+VS\s+/u)
      .map((part) => part.trim())
      .filter(Boolean);
    for (const part of parts) {
      const cleaned = cleanCompanyContextPrefix(part);
      if (!cleaned || isNoisyCompanyContext(cleaned)) continue;
      candidates.push(...Array.from(cleaned.matchAll(/[\u4e00-\u9fa5A-Za-z0-9·&（）()]{2,28}(?:股份有限公司|有限责任公司|有限公司|集团|公司|科技|半导体|机器人|生物|医药|医疗|智能|电子|材料)/g)).map((match) => match[0]));
      candidates.push(...Array.from(cleaned.matchAll(/\b[A-Z][A-Za-z0-9&.,'\- ]{1,48}\b(?:Inc\.?|Ltd\.?|Limited|Corporation|Corp\.?|Company|Co\.?|Semiconductor|Robotics|Technologies|Technology)\b/g)).map((match) => match[0]));
    }
  }
  return normalizeLabels(candidates)
    .map(cleanCompanyLabel)
    .filter((label) => label.length >= 2 && !COMMON_COMPANY_FALSE_POSITIVES.has(label) && !isNoisyCompanyLabel(label))
    .slice(0, MAX_COMPANY_NODES);
}

function extractMetricTerms(text) {
  const value = String(text || "");
  const patterns = [
    /(?:[\u4e00-\u9fa5A-Za-z0-9+./ -]{0,28})?(?:市场规模|出货量|渗透率|毛利率|复合增速|CAGR|增长率|市占率|份额|收入|营收|成本|带宽|延迟|容量|功耗|良率)\s*(?:约|为|达到|达|超过|接近|:|：)?\s*\d+(?:\.\d+)?\s*(?:%|％|亿元|亿美元|万元|亿|万|GB\/s|TB\/s|MB\/s|GB|TB|ms|μs|ns|W|kW|倍|台|套|片|颗)/gi,
    /\b(?:CAGR|YoY|TAM|SAM|SOM)\s*(?:为|约|达到|达|:|：)?\s*\d+(?:\.\d+)?\s*(?:%|％)/gi,
    /\d+(?:\.\d+)?\s*(?:%|％|亿元|亿美元|万元|GB\/s|TB\/s|MB\/s|GB|TB|ms|μs|ns|W|kW)\s*(?:市场规模|出货量|渗透率|毛利率|复合增速|CAGR|增长率|市占率|份额|收入|营收|成本|带宽|延迟|容量|功耗|良率)/gi
  ];
  const candidates = patterns.flatMap((pattern) => Array.from(value.matchAll(pattern)).map((match) => match[0]));
  return normalizeLabels(candidates)
    .map(cleanMetricLabel)
    .filter((label) => label.length >= 4 && /\d/.test(label))
    .slice(0, MAX_METRIC_NODES);
}

function extractStandardTerms(text) {
  const candidates = [];
  const patterns = [
    /\b(?:ONFI|JEDEC|IEEE|ACM|ISO|IEC|CXL|NVMe|PCIe|UCIe|HBM|IEDM|ISSCC|MSST|FAST)\b(?:\s*\d+(?:\.\d+)?)?/g,
    /\bGB\/T\s*\d+(?:-\d+)?\b/g,
    /[\u4e00-\u9fa5A-Za-z0-9+.-]{2,30}(?:标准|规范|白皮书|技术文档|产品简报)/g
  ];
  for (const pattern of patterns) {
    candidates.push(...Array.from(String(text || "").matchAll(pattern)).map((match) => match[0]));
  }
  return normalizeLabels(candidates).slice(0, MAX_STANDARD_NODES);
}

function extractPendingReferences(text) {
  const section = extractSection(text, "待核验参考") || "";
  const fallback = extractSection(text, "参考来源") || "";
  const candidates = [...section.split(/\n+/), ...fallback.split(/\n+/)]
    .map((line) => line.replace(/^\s*(?:[-*+]|\[\d+\]|\d+[.)、])\s*/u, "").trim())
    .filter((line) => line && !isHttpUrl(line) && !/https?:\/\//i.test(line))
    .filter((line) => line.length >= 8 && line.length <= 220);
  return normalizeLabels(candidates).slice(0, MAX_PENDING_REFERENCES);
}

function extractSection(text, heading) {
  const pattern = new RegExp(`^#{1,6}\\s*${escapeRegExp(heading)}\\s*$`, "m");
  const match = String(text || "").match(pattern);
  if (!match) return "";
  const start = match.index + match[0].length;
  const rest = text.slice(start);
  const next = rest.search(/^#{1,6}\s+\S+/m);
  return (next >= 0 ? rest.slice(0, next) : rest).trim();
}

function findEvidence(text, label) {
  const value = String(text || "");
  const target = String(label || "").trim();
  if (!target) return "";
  const index = value.indexOf(target);
  if (index < 0) return "";
  const start = Math.max(0, index - 80);
  const end = Math.min(value.length, index + target.length + 120);
  return value.slice(start, end).replace(/\s+/g, " ").trim();
}

function cleanCompanyLabel(label) {
  return cleanCompanyContextPrefix(String(label || ""))
    .replace(/^[\s:：,，。；;、和与及]+/u, "")
    .replace(/[\s:：,，。；;、]+$/u, "")
    .trim();
}

function cleanCompanyContextPrefix(value) {
  return String(value || "")
    .replace(/^\s*(?:主要玩家|主要企业|重点企业|代表企业|相关企业|包括|包含|例如|如|投资方|竞品|竞争对手|客户|供应商|合作方|公司|企业)\s*(?:为|包括|包含|有|是|：|:)?\s*/u, "")
    .trim();
}

function isNoisyCompanyContext(value) {
  const text = String(value || "").trim();
  if (!text) return true;
  if (/^(?:标题|title|摘要|来源|正文解析|系统提示|用户提示|提示词|问题|回答|参考来源|待核验参考)\s*[:：]/i.test(text)) return true;
  return /系统没有信息|暂无|未披露|不详|无公开|没有信息|缺少信息|无法确认|不可得|待补充/.test(text);
}

function isNoisyCompanyLabel(label) {
  const text = String(label || "").trim();
  if (!text) return true;
  if (COMMON_COMPANY_FALSE_POSITIVES.has(text)) return true;
  if (/^(?:主要|相关|代表|重点)?(?:公司|企业|玩家|厂商|客户|供应商|合作方)$/u.test(text)) return true;
  return /系统没有信息|暂无|未披露|不详|无公开|没有信息|缺少信息|无法确认|待补充|标题/.test(text);
}

function cleanMetricLabel(label) {
  return String(label || "")
    .replace(/\s+/g, " ")
    .replace(/^[\s:：,，。；;、]+/u, "")
    .replace(/[\s。；;]+$/u, "")
    .trim();
}

function normalizeReportTitle(value) {
  return String(value || "")
    .replace(/\s*(?:行业|技术|研究|报告|Deep Research|概览|商业前景|投资价值)+$/gi, "")
    .trim();
}

function researchTemplateLabel(entry = {}) {
  const labels = {
    industry_overview: "行业概览",
    technical: "技术研究",
    commercial: "商业前景",
    investment: "投资价值"
  };
  const key = String(entry.researchTemplate || entry.researchPlan?.template || "").trim();
  return labels[key] || "";
}

module.exports = {
  isIndustryReportEntry,
  buildReportText,
  extractTopics,
  extractTechnologyTerms,
  extractCompanyTerms,
  extractMetricTerms,
  extractStandardTerms,
  extractPendingReferences,
  findEvidence
};
