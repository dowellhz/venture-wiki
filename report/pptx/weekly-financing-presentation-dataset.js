"use strict";

const { cleanInlineMarkdown, normalizePdfMarkdown } = require("../entry-pdf-markdown.js");
const { parseMarkdownDocument } = require("../markdown-pdf-parser.js");
const {
  classifyEntryPresentationCandidate
} = require("./entry-presentation-candidate-policy.js");
const {
  buildIndustryResearchNarrative
} = require("./weekly-financing-presentation-research.js");
const {
  mergePresentationEvents,
  parseAppendixFinancingEvents
} = require("./weekly-financing-presentation-events.js");

const REGION_SECTIONS = new Map([
  ["中国医疗融资公司", "china"],
  ["海外医疗融资公司", "overseas"],
  ["美国医疗融资公司", "overseas"],
  ["中国AI融资与公司动态", "china"],
  ["海外AI融资与公司动态", "overseas"]
]);
const SECTOR_SECTIONS = new Set(["医疗细分赛道分析", "模型、基础设施与应用层信号"]);

function buildWeeklyFinancingPresentationDataset(entry = {}) {
  if (entry.renderMode !== "markdown") return emptyDataset();
  const industry = classifyEntryPresentationCandidate(entry)?.industry || "";
  const blocks = parseMarkdownDocument(normalizePdfMarkdown(String(entry.companyIntro || "")));
  const events = mergePresentationEvents([
    parseFinancingEvents(blocks),
    parseAppendixFinancingEvents(blocks, cleanText)
  ], cleanText);
  applySectorTables(events, blocks);
  const facts = [];
  events.forEach((event) => addEventFacts(event, facts));
  const summary = buildSummary(entry, events, blocks, facts);
  const research = buildIndustryResearchNarrative(blocks, cleanText);
  const sectors = groupEvents(events, "sector", facts, "sector");
  const rounds = groupEvents(events, "round", facts, "round");
  return {
    schemaVersion: 1,
    kind: "weekly-financing",
    industry,
    research,
    summary,
    events,
    sectors,
    rounds,
    metrics: buildMetrics(summary, industry),
    visuals: buildVisuals(summary, sectors, rounds, entry.financingGrowth, entry.reportCharts, facts),
    facts
  };
}

function parseFinancingEvents(blocks = []) {
  const events = [];
  let region = "";
  let current = null;
  const flush = () => {
    if (!current?.company) return;
    current.disclosed = Boolean(current.amountLabel && !/未披露|不详|未知/.test(current.amountLabel));
    current.investors = splitInvestors(current.investorsLabel);
    current.evidenceSnippets = Array.from(new Set(current.evidenceSnippets)).slice(0, 8);
    events.push(current);
  };
  for (const block of blocks) {
    if (block.type === "heading" && block.level === 1) {
      flush();
      current = null;
      region = REGION_SECTIONS.get(cleanText(block.text)) || "";
      continue;
    }
    if (!region) continue;
    if (block.type === "heading" && [2, 3].includes(block.level)) {
      flush();
      const heading = cleanText(block.text);
      current = {
        id: `event-${events.length + 1}`,
        company: heading.replace(/^\d+[.、]\s*/, "").split("——")[0].trim(),
        region,
        date: "",
        round: "",
        amountLabel: "",
        investorsLabel: "",
        investors: [],
        direction: "",
        sector: "",
        disclosed: false,
        evidenceSnippets: heading ? [heading] : [],
        factIds: []
      };
      continue;
    }
    if (!current || !["list", "paragraph"].includes(block.type)) continue;
    const text = cleanText(block.text);
    if (!text) continue;
    const labelled = parseLabelledValue(text);
    if (labelled) {
      assignEventLabel(current, labelled.label, labelled.value);
      current.evidenceSnippets.push(`${labelled.label}：${labelled.value}`);
    }
  }
  flush();
  return events;
}

function applySectorTables(events = [], blocks = []) {
  const byCompany = new Map(events.map((event) => [comparable(event.company), event]));
  let inSectorSection = false;
  let sector = "";
  for (const block of blocks) {
    if (block.type === "heading" && block.level === 1) {
      inSectorSection = SECTOR_SECTIONS.has(cleanText(block.text));
      sector = "";
      continue;
    }
    if (!inSectorSection) continue;
    if (block.type === "heading" && block.level === 3) {
      sector = cleanText(block.text).replace(/^\d+[.、]\s*/, "");
      continue;
    }
    if (!sector || block.type !== "table") continue;
    const rows = Array.isArray(block.rows) ? block.rows : [];
    const headers = (rows[0] || []).map(cleanText);
    const companyIndex = headers.indexOf("公司");
    const directionIndex = headers.indexOf("核心方向");
    if (companyIndex < 0) continue;
    for (const row of rows.slice(1)) {
      const company = cleanText(row?.[companyIndex]);
      const event = byCompany.get(comparable(company));
      if (!event) continue;
      event.sector = sector;
      if (!event.direction && directionIndex >= 0) event.direction = cleanText(row?.[directionIndex]);
      event.evidenceSnippets.push((row || []).map(cleanText).filter(Boolean).join(" | "));
    }
  }
}

function buildSummary(entry, events, blocks, facts) {
  const eventCount = events.length || positiveInteger(entry.weeklyFinancing?.eventCount);
  const chinaCount = events.filter((event) => event.region === "china").length
    || positiveInteger(entry.weeklyFinancing?.cnEvents);
  const overseasCount = events.filter((event) => event.region === "overseas").length
    || positiveInteger(entry.weeklyFinancing?.overseasEvents);
  const disclosedCount = events.filter((event) => event.disclosed).length;
  const undisclosedCount = Math.max(0, eventCount - disclosedCount);
  const summaryText = readSummaryText(blocks);
  const disclosedTotalCnyBillion = parseDisclosedTotal(summaryText);
  const summaryFactIds = [];
  appendFact(facts, summaryFactIds, "summary.eventCount", eventCount, `${eventCount} 起融资事件`);
  appendFact(facts, summaryFactIds, "summary.chinaCount", chinaCount, `中国 ${chinaCount} 起`);
  appendFact(facts, summaryFactIds, "summary.overseasCount", overseasCount, `海外 ${overseasCount} 起`);
  appendFact(facts, summaryFactIds, "summary.disclosedCount", disclosedCount, `${disclosedCount} 起披露金额`);
  if (disclosedTotalCnyBillion !== null) {
    appendFact(facts, summaryFactIds, "summary.disclosedTotalCnyBillion", disclosedTotalCnyBillion, summaryText);
  }
  return {
    eventCount,
    chinaCount,
    overseasCount,
    disclosedCount,
    undisclosedCount,
    disclosureRate: eventCount ? Math.round((disclosedCount / eventCount) * 100) : 0,
    disclosedTotalCnyBillion,
    factIds: summaryFactIds
  };
}

function addEventFacts(event, facts) {
  const fields = [
    ["company", event.company],
    ["region", event.region],
    ["date", event.date],
    ["round", event.round],
    ["amount", event.amountLabel],
    ["investors", event.investorsLabel],
    ["sector", event.sector],
    ["direction", event.direction]
  ];
  for (const [field, value] of fields) {
    if (!value) continue;
    appendFact(facts, event.factIds, `events.${event.id}.${field}`, value, findEvidence(event, value));
  }
}

function groupEvents(events, field, facts, prefix) {
  const groups = new Map();
  for (const event of events) {
    const name = String(event[field] || "").trim();
    if (!name) continue;
    const group = groups.get(name) || { name, eventCount: 0, chinaCount: 0, overseasCount: 0, companies: [], factIds: [] };
    group.eventCount += 1;
    group[`${event.region}Count`] += 1;
    group.companies.push(event.company);
    group.factIds.push(...event.factIds.filter((id) => id.endsWith(`.${field}`)));
    groups.set(name, group);
  }
  return Array.from(groups.values())
    .sort((a, b) => b.eventCount - a.eventCount || a.name.localeCompare(b.name, "zh-CN"))
    .map((group, index) => {
      appendFact(facts, group.factIds, `${prefix}.${index + 1}.eventCount`, group.eventCount, group.companies.join("、"), {
        formula: `count(events where ${field} = ${group.name})`
      });
      return { ...group, factIds: Array.from(new Set(group.factIds)) };
    });
}

function buildMetrics(summary, industry = "") {
  const disclosureMetric = summary.disclosedTotalCnyBillion === null
    ? metric("disclosure-rate", "金额披露率", `${summary.disclosureRate}%`, `${summary.disclosedCount} 起披露`, "positive", summary.factIds)
    : metric("disclosed-total", "披露总额", `${summary.disclosedTotalCnyBillion} 亿元`, "报告披露口径", "positive", summary.factIds);
  return [
    metric("event-count", "融资事件", `${summary.eventCount} 起`, `中国 ${summary.chinaCount} · 海外 ${summary.overseasCount}`, "navy", summary.factIds),
    disclosureMetric,
    metric("china-count", "中国事件", `${summary.chinaCount} 起`, regionMetricDetail("中国", industry), "china", summary.factIds),
    metric("overseas-count", "海外事件", `${summary.overseasCount} 起`, regionMetricDetail("海外", industry), "overseas", summary.factIds)
  ];
}

function regionMetricDetail(region, industry) {
  if (industry === "medical") return `${region}医疗融资样本`;
  if (industry === "ai") return `${region} AI 融资样本`;
  return `${region}融资样本`;
}

function buildVisuals(summary, sectors, rounds, financingGrowth, reportCharts, facts) {
  const persistedReportVisuals = buildPersistedVisuals(reportCharts, facts, "report-chart");
  const visuals = [...persistedReportVisuals, ...buildGrowthVisuals(financingGrowth, facts)];
  if (persistedReportVisuals.length) return visuals;
  if (summary.chinaCount || summary.overseasCount) {
    visuals.push({
      id: "region-event-count",
      chartType: "bar",
      title: summary.overseasCount > summary.chinaCount ? "海外融资事件数量领先中国" : "中国融资事件数量不低于海外",
      takeaway: `中国 ${summary.chinaCount} 起，海外 ${summary.overseasCount} 起。`,
      colorRoles: ["china", "overseas"],
      series: [{ name: "融资事件", labels: ["中国", "海外"], values: [summary.chinaCount, summary.overseasCount] }],
      factIds: summary.factIds
    });
  }
  appendGroupVisual(visuals, "sector-event-count", sectors, "赛道事件分布", "sector");
  appendGroupVisual(visuals, "round-event-count", rounds, "轮次事件分布", "round");
  return visuals;
}

function buildGrowthVisuals(financingGrowth = null, facts = []) {
  return buildPersistedVisuals(financingGrowth, facts, "growth").slice(0, 2);
}

function buildPersistedVisuals(collection = null, facts = [], factPrefix = "chart") {
  const charts = Array.isArray(collection?.charts) ? collection.charts : [];
  return charts.map((chart, chartIndex) => {
    const categories = (Array.isArray(chart?.categories) ? chart.categories : []).map(cleanText).slice(0, 12);
    const series = (Array.isArray(chart?.series) ? chart.series : []).map((item) => ({
      name: cleanText(item?.name || "数据"),
      labels: categories,
      values: (Array.isArray(item?.values) ? item.values : []).slice(0, categories.length)
    })).filter((item) => (
      item.values.length === categories.length
      && item.values.length >= 2
      && item.values.every(Number.isFinite)
    ));
    if (!categories.length || !series.length) return null;
    const factIds = [];
    series.forEach((item) => item.values.forEach((value, index) => {
      appendFact(
        facts,
        factIds,
        `${factPrefix}.${chartIndex + 1}.${index + 1}`,
        value,
        `${categories[index]}：${item.name} ${value}${chart.unit ? ` ${cleanText(chart.unit)}` : ""}`,
        { formula: cleanText(chart.evidence?.formula || "group financing events by persisted report period") }
      );
    }));
    return {
      id: cleanText(chart.id || `growth-${chartIndex + 1}`),
      chartType: chart.kind === "bar" ? "column" : "line",
      title: cleanText(chart.title || "融资增长趋势"),
      takeaway: cleanText(chart.takeaway || ""),
      colorRoles: [chartIndex === 0 ? "navy" : "positive"],
      series,
      factIds
    };
  }).filter(Boolean);
}

function appendGroupVisual(visuals, id, groups, fallbackTitle, kind) {
  const selected = groups.slice(0, 7);
  if (selected.length < 2) return;
  const leadingName = displayGroupName(selected[0].name);
  visuals.push({
    id,
    chartType: "bar",
    title: `${leadingName}是本周${kind === "sector" ? "最密集赛道" : "出现最多的融资轮次"}`,
    takeaway: `${fallbackTitle}按报告明示交易逐笔统计。`,
    colorRoles: selected.map((_item, index) => index === 0 ? "navy" : "overseas"),
    series: [{ name: "融资事件", labels: selected.map((item) => displayGroupName(item.name)), values: selected.map((item) => item.eventCount) }],
    factIds: Array.from(new Set(selected.flatMap((item) => item.factIds)))
  });
}

function displayGroupName(value) {
  return String(value || "").replace(/（[^）]*）/g, "").trim();
}

function metric(id, label, value, detail, colorRole, factIds) {
  return { id, label, value, detail, colorRole, factIds: Array.from(new Set(factIds || [])) };
}

function assignEventLabel(event, label, value) {
  const field = new Map([
    ["融资日期", "date"],
    ["轮次", "round"],
    ["融资轮次", "round"],
    ["金额", "amountLabel"],
    ["融资金额", "amountLabel"],
    ["投资方", "investorsLabel"],
    ["投资机构", "investorsLabel"],
    ["业务方向", "direction"]
  ]).get(label);
  if (field && !event[field]) event[field] = value;
}

function parseLabelledValue(text) {
  const match = String(text || "").match(/^([^：:]{1,18})[：:]\s*(.+)$/);
  return match ? { label: cleanText(match[1]), value: cleanText(match[2]) } : null;
}

function splitInvestors(value) {
  return String(value || "").split(/[、，,；;]/).map(cleanText).filter(Boolean).slice(0, 12);
}

function readSummaryText(blocks) {
  let active = false;
  const parts = [];
  for (const block of blocks) {
    if (block.type === "heading" && block.level === 1) {
      if (active) break;
      active = ["摘要", "本周投资简报", "本周核心行业判断", "本周核心资本信号"]
        .includes(cleanText(block.text));
      continue;
    }
    if (active && !["blank", "rule"].includes(block.type)) parts.push(cleanText(block.text));
  }
  return parts.filter(Boolean).join(" ");
}

function parseDisclosedTotal(text) {
  const patterns = [
    /(?:披露|总计|合计)[^。；]{0,20}?(\d+(?:\.\d+)?)\s*亿元(?:人民币)?/,
    /总额[^。；]{0,12}?(\d+(?:\.\d+)?)\s*亿元(?:人民币)?/
  ];
  for (const pattern of patterns) {
    const match = String(text || "").match(pattern);
    if (match) return Number(match[1]);
  }
  return null;
}

function appendFact(facts, target, field, value, evidenceSnippet, extra = {}) {
  if (value === "" || value === null || value === undefined) return;
  const id = `fact-${facts.length + 1}`;
  facts.push({ id, field, value, evidenceSnippet: cleanText(evidenceSnippet), ...extra });
  target.push(id);
}

function findEvidence(event, value) {
  return event.evidenceSnippets.find((snippet) => comparable(snippet).includes(comparable(value))) || event.evidenceSnippets[0] || "";
}

function cleanText(value) {
  return cleanInlineMarkdown(String(value || ""))
    .replace(/[<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function comparable(value) {
  return cleanText(value).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : 0;
}

function emptyDataset() {
  return {
    schemaVersion: 1,
    kind: "weekly-financing",
    research: { version: 1, mode: "", sections: [], coreConclusion: "" },
    summary: {},
    events: [],
    sectors: [],
    rounds: [],
    metrics: [],
    visuals: [],
    facts: []
  };
}

module.exports = {
  buildIndustryResearchNarrative,
  buildWeeklyFinancingPresentationDataset
};
