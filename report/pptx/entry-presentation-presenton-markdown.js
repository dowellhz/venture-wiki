"use strict";

const {
  VC_PRESENTATION_DESIGN_PLAYBOOK
} = require("./presentation-vc-design-playbook.js");

function buildPresentonSlidesMarkdown(plan = {}) {
  return (plan.slides || []).map((slide) => renderSlideMarkdown(slide)).filter(Boolean);
}

function buildPresentonInstructions(plan = {}) {
  const playbook = VC_PRESENTATION_DESIGN_PLAYBOOK;
  const palette = playbook.visualSystem.palette;
  const density = playbook.density;
  return [
    `设计规范版本：${playbook.version}。`,
    `面向${playbook.communicationJob.audience}制作一份 16:9 中文演示文稿。`,
    playbook.communicationJob.purpose,
    `严格逐页遵循提供的页面大纲：${playbook.renderingContract.externalRenderer}。`,
    "只使用大纲里的事实，不联网搜索，不补充常识，不虚构数字、来源、结论或公司信息。",
    `${playbook.visualSystem.base}；避免大面积底色、渐变、照片和装饰性插图。`,
    `结构色 ${palette.structure}；中国交易 ${palette.china}；海外交易 ${palette.overseas}；积极信号 ${palette.positive}；风险 ${palette.risk}。`,
    `${playbook.visualSystem.hierarchy}；每页只表达一个核心判断。`,
    `标题至少 ${playbook.visualSystem.typography.slideTitleMinimumPt}pt 且不得换行；正文至少 ${playbook.visualSystem.typography.bodyMinimumPt}pt，内容过多时先删减而不是缩小字号。`,
    `单页最多 ${density.maximumBullets} 条要点；表格最多 ${density.maximumTableColumns} 列、${density.maximumTableRows} 行；指标卡最多 ${density.maximumMetrics} 个。`,
    "数据页优先使用原生可编辑图表或表格，完整保留输入数据、单位和页面结论。",
    "不要把页面做成密集仪表盘、按钮、标签或重复卡片网格；优先使用单一主构图和充足留白。",
    playbook.narrative.closingRule,
    `演示标题：${cleanInline(plan.title || "Enterprise Wiki 报告")}`
  ].join("\n");
}

function renderSlideMarkdown(slide = {}) {
  const title = slide.kind === "cover" ? normalizeCoverTitle(slide.title) : slide.title;
  const lines = [`# ${escapeMarkdown(title || "内容")}`];
  if (slide.kicker) lines.push(`\n${escapeMarkdown(slide.kicker)}`);
  if (slide.subtitle) lines.push(`\n${escapeMarkdown(slide.subtitle)}`);
  if (slide.statement) lines.push(`\n## ${escapeMarkdown(slide.statement)}`);
  if (slide.takeaway) lines.push(`\n## 核心判断\n${escapeMarkdown(slide.takeaway)}`);
  if (slide.kind === "cover") appendCover(lines, slide);
  else if (slide.kind === "metrics") appendMetrics(lines, slide.metrics);
  else if (slide.kind === "chart") appendChart(lines, slide);
  else if (slide.kind === "table") appendTable(lines, slide.headers, slide.rows);
  else if (slide.kind === "deal") appendDeal(lines, slide);
  else if (slide.kind === "sources") appendSources(lines, slide);
  else appendBullets(lines, slide.bullets || slide.points || slide.items);
  return lines.join("\n").trim();
}

function appendCover(lines, slide) {
  const tags = (slide.tags || []).map(cleanInline).filter(Boolean);
  if (tags.length) lines.push(`\n${tags.join(" · ")}`);
  if (slide.generatedAt) lines.push(`\n${normalizeDisplayDate(slide.generatedAt)}`);
}

function appendMetrics(lines, metrics = []) {
  const rows = metrics.map((metric) => [metric.label, metric.value, metric.detail]);
  appendTable(lines, ["指标", "数值", "说明"], rows);
}

function appendChart(lines, slide) {
  const series = Array.isArray(slide.series) ? slide.series : [];
  const categories = series[0]?.categories || [];
  const headers = ["维度", ...series.map((item) => item.name || "数值")];
  const rows = categories.map((category, index) => [
    category,
    ...series.map((item) => item.values?.[index] ?? "-")
  ]);
  appendTable(lines, headers, rows);
}

function appendDeal(lines, slide) {
  appendTable(lines, ["公司", "轮次", "金额"], [[slide.company, slide.round || "-", slide.amount || "-"]]);
  if (slide.thesis) lines.push(`\n## 投资判断\n${escapeMarkdown(slide.thesis)}`);
  appendBullets(lines, slide.highlights, "亮点");
  appendBullets(lines, slide.risks, "风险");
}

function appendSources(lines, slide) {
  if (slide.note) lines.push(`\n${escapeMarkdown(slide.note)}`);
  const sources = (slide.sources || []).map((source) => [
    source.code || "-",
    source.title || "来源",
    source.detail || source.url || "-"
  ]);
  if (sources.length) appendTable(lines, ["编号", "来源", "说明"], sources);
}

function appendBullets(lines, values = [], heading = "") {
  const items = (Array.isArray(values) ? values : []).map(cleanInline).filter(Boolean);
  if (!items.length) return;
  if (heading) lines.push(`\n## ${escapeMarkdown(heading)}`);
  lines.push(...items.map((item) => `- ${escapeMarkdown(item)}`));
}

function appendTable(lines, headers = [], rows = []) {
  const normalizedHeaders = headers.map((value) => escapeCell(value));
  if (!normalizedHeaders.length || !rows.length) return;
  lines.push(`\n| ${normalizedHeaders.join(" | ")} |`);
  lines.push(`| ${normalizedHeaders.map(() => "---").join(" | ")} |`);
  for (const row of rows) {
    lines.push(`| ${normalizedHeaders.map((_header, index) => escapeCell(row?.[index] ?? "-")).join(" | ")} |`);
  }
}

function escapeCell(value) {
  return escapeMarkdown(value).replaceAll("|", "\\|").replace(/\s+/g, " ");
}

function escapeMarkdown(value) {
  return cleanInline(value).replace(/([\\`*_{}\[\]<>])/g, "\\$1");
}

function cleanInline(value) {
  return String(value ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function normalizeDisplayDate(value) {
  const source = cleanInline(value);
  const match = source.match(/^\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : source;
}

function normalizeCoverTitle(value) {
  return cleanInline(value).replace(/\s*[|｜]\s*\d{4}-\d{2}-\d{2}\s*$/, "").trim();
}

module.exports = {
  buildPresentonInstructions,
  buildPresentonSlidesMarkdown,
  normalizeCoverTitle,
  renderSlideMarkdown
};
