"use strict";

const VALUATION_BOUNDARY = "系统情景假设（非事实）：下表历史收入基数来自就近标注的招股书页码；估值倍数、隐含价值与触发条件仅为敏感性分析，不代表发行定价。";

function formatProspectusValuationScenarioContract() {
  return [
    "Bear/Base/Bull 估值情景必须直接消费给定的结构化估值输入，不得把已经披露的收入、倍数或可复算估值写成『-』。",
    "表格至少包含：情景、收入基数、收入/增长假设、估值指标与倍数、隐含价值、计算公式、触发条件；Bear、Base、Bull 三行必须全部填写。",
    "每行必须展示可复算公式，例如『3.46359亿元 × 3.0x = 10.39亿元』，并就近标注收入期间和真实 Page N。",
    "历史收入属于招股书事实；未来增速、估值倍数和情景价值必须标注『系统情景假设（非事实）』或『敏感性分析』。",
    "使用 P/S 时结果列必须称为股权价值；使用 EV/Sales 时结果列称为企业价值，并说明净现金/净债务到股权价值的桥接。不得混用口径。",
    "发行价未披露不妨碍做敏感性分析；可以明确说明无法判断发行估值是否便宜，但不得因此输出空情景表。"
  ].map((rule, index) => `${index + 1}. ${rule}`).join("\n");
}

function ensureProspectusValuationScenarioBoundary(markdown = "") {
  const report = String(markdown || "");
  const heading = /(?:^|\n)#{2,6}\s*Bear\s*\/\s*Base\s*\/\s*Bull\s*估值情景\s*(?:\n|$)/iu.exec(report);
  if (!heading) return report;
  const sectionStart = heading.index + heading[0].length;
  const remainder = report.slice(sectionStart);
  const nextHeading = remainder.search(/\n#{1,2}\s+/u);
  const section = nextHeading >= 0 ? remainder.slice(0, nextHeading) : remainder;
  if (/(?:系统情景假设|敏感性分析|非事实)/u.test(section)) return report;
  return `${report.slice(0, sectionStart)}\n${VALUATION_BOUNDARY}\n${report.slice(sectionStart)}`;
}

module.exports = {
  VALUATION_BOUNDARY,
  ensureProspectusValuationScenarioBoundary,
  formatProspectusValuationScenarioContract
};
