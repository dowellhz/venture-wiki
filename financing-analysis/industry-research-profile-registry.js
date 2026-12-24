"use strict";

const {
  REPORT_CADENCES,
  REPORT_MODES,
  normalizeCadence,
  normalizeVariant
} = require("./industry-research-contract.js");

const WEEKLY_CAPITAL_FLOW_HEADINGS = Object.freeze([
  "本周核心资本信号",
  "样本边界与数据质量",
  "资本流向与结构变化",
  "大额事件与异常值",
  "早期资本结构",
  "地区与阶段对照",
  "反向证据与证伪条件",
  "事件与来源附录"
]);

const WEEKLY_INDUSTRY_HEADINGS = Object.freeze([
  "本周核心行业判断",
  "行业边界与样本质量",
  "行业阶段与关键变量",
  "价值链与资本流向",
  "需求侧与商业化证据",
  "战略群组与公司证据",
  "行业机会地图",
  "反向证据与证伪指标",
  "事件与来源附录"
]);

const MONTHLY_CAPITAL_FLOW_HEADINGS = Object.freeze([
  "执行摘要",
  "研究边界与方法",
  "资本市场阶段",
  "行业与阶段资本流向",
  "早期资本结构",
  "大额事件与集中度",
  "地区与机构结构",
  "资本信号与基本面边界",
  "机会与风险地图",
  "上期判断复盘",
  "反向证据与情景",
  "数据与来源附录"
]);

const MONTHLY_INDUSTRY_HEADINGS = Object.freeze([
  "执行摘要",
  "行业定义与研究方法",
  "行业阶段判断",
  "需求与市场驱动",
  "产业链、价值链与利润池",
  "技术路线与关键瓶颈",
  "竞争格局与战略群组",
  "资本流向与基本面背离",
  "国内外结构对比",
  "赢家形态",
  "投资机会地图",
  "上期判断复盘",
  "反向证据与情景",
  "数据与来源附录"
]);

function getIndustryResearchProfile(input = {}) {
  const cadence = normalizeCadence(input.cadence || input.reportKind);
  const variant = normalizeVariant(input.variant);
  const mode = ["ai", "healthcare"].includes(variant)
    ? REPORT_MODES.INDUSTRY_RESEARCH
    : REPORT_MODES.CAPITAL_FLOW;
  const monthly = cadence === REPORT_CADENCES.MONTHLY;
  return Object.freeze({
    version: "1",
    cadence,
    variant,
    mode,
    title: resolveTitle({ cadence, variant, mode }),
    headings: resolveHeadings({ monthly, mode }),
    baselineWindow: monthly ? "过去3至6个完整自然月" : "过去4至8个完整自然周",
    objectives: resolveObjectives(mode, monthly),
    companyRole: "公司只作为验证、反驳或限定行业判断的证据，不按公司逐篇展开",
    appendixHeading: monthly ? "数据与来源附录" : "事件与来源附录"
  });
}

function resolveHeadings({ monthly, mode }) {
  if (monthly && mode === REPORT_MODES.INDUSTRY_RESEARCH) return MONTHLY_INDUSTRY_HEADINGS;
  if (monthly) return MONTHLY_CAPITAL_FLOW_HEADINGS;
  if (mode === REPORT_MODES.INDUSTRY_RESEARCH) return WEEKLY_INDUSTRY_HEADINGS;
  return WEEKLY_CAPITAL_FLOW_HEADINGS;
}

function resolveTitle({ cadence, variant, mode }) {
  const cadenceLabel = cadence === REPORT_CADENCES.MONTHLY ? "月度" : cadence === REPORT_CADENCES.MID_MONTH ? "月中" : "周度";
  if (mode === REPORT_MODES.CAPITAL_FLOW) {
    const scope = variant === "cn" ? "中国" : variant === "overseas" ? "海外" : "国内外";
    return `${scope}资本流向${cadenceLabel}研究`;
  }
  const industry = variant === "healthcare" ? "医疗健康" : "AI";
  return `${industry}行业${cadenceLabel}研究`;
}

function resolveObjectives(mode, monthly) {
  if (mode === REPORT_MODES.CAPITAL_FLOW) {
    return monthly ? [
      "判断资本市场阶段以及行业、轮次、地区和机构的结构迁移",
      "区分持续资本变化与单笔大额事件造成的异常",
      "明确资本信号的基本面证据边界和反向情景"
    ] : [
      "识别相对历史基线发生变化的资本流向",
      "解释大额异常、早期资本结构和地区差异",
      "避免把单周融资热度外推为行业需求"
    ];
  }
  return monthly ? [
    "判断行业阶段、需求驱动、技术路线和竞争结构",
    "解释价值链、利润池和资本与基本面的背离",
    "形成赢家形态、机会地图和可复盘行业命题"
  ] : [
    "只保留相对上期发生变化的核心行业命题",
    "同时验证需求侧、价值链、商业化和资本证据",
    "用战略群组和反例验证行业判断而非平铺公司"
  ];
}

module.exports = {
  MONTHLY_CAPITAL_FLOW_HEADINGS,
  MONTHLY_INDUSTRY_HEADINGS,
  WEEKLY_CAPITAL_FLOW_HEADINGS,
  WEEKLY_INDUSTRY_HEADINGS,
  getIndustryResearchProfile
};
