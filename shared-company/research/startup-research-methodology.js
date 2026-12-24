"use strict";

const STARTUP_RESEARCH_METHODOLOGY = Object.freeze({
  id: "startupresearch_highlights",
  version: 2,
  referenceName: "StartupResearch",
  referenceUrl: "https://startupresearch.co.kr/eng/",
  targetFields: Object.freeze(["技术与产品壁垒", "竞争格局与差异化"]),
  evidenceRoles: Object.freeze([
    "企业官网、产品文档或申报材料中的公开能力信息",
    "客户、认证、测评、量产或商业数据中的验证事实",
    "竞品官网、行业资料或客户替代方案中的比较事实"
  ])
});

function buildStartupResearchFieldInstruction(fieldName = "") {
  if (fieldName === "技术与产品壁垒") {
    return [
      "采用 StartupResearch 式投资者摘要结构，输出 1-3 条简洁、各自独立的证据型结论，不为凑数量补写。",
      "依次优先回答：产品或技术能力是什么；客户、认证、测评、量产或商业数据如何验证；该优势为何难复制以及边界在哪里。",
      "只有产品能力而没有持续性证据时，必须明确称为当前产品优势，不得提升为长期壁垒。"
    ].join(" ");
  }
  if (fieldName === "竞争格局与差异化") {
    return [
      "采用 StartupResearch 式投资者摘要结构，输出 1-3 条简洁、各自独立的证据型结论，不为凑数量补写。",
      "依次优先回答：公司所处分层及直接竞品、间接替代或客户自建方案；有来源支持的产品、性能/成本、客户/渠道、交付或合规比较；差异化、相对弱点与增长边界。",
      "只有企业官网或新闻稿中的单方信息而没有可核验比较依据时留空。"
    ].join(" ");
  }
  return "";
}

function buildStartupResearchPlanningInstruction() {
  return [
    "壁垒与竞争研究采用 StartupResearch 公开公司样本的决策摘要方法：少量结论、每条只表达一件事，并把产品能力、市场/商业验证和增长或边界分开。",
    "StartupResearch 是分析结构参考，不是目标公司的事实来源；目标公司事实仍须来自可定位的公司材料、官网、独立测评、客户/认证信息、竞品资料或行业资料。",
    "正文必须按实际来源使用“官网公开信息”“新闻稿信息”“媒体报道”或“现有公开资料”等中性表述；禁止使用“公司自述”“企业自述”或“自述性证据”。",
    "检索必须同时覆盖能力事实、验证事实和比较事实；没有正文证据时保持字段缺失，不得用搜索摘要或方法论示例补齐。"
  ].join(" ");
}

function startupResearchMethodologySnapshot() {
  return {
    id: STARTUP_RESEARCH_METHODOLOGY.id,
    version: STARTUP_RESEARCH_METHODOLOGY.version,
    referenceName: STARTUP_RESEARCH_METHODOLOGY.referenceName,
    referenceUrl: STARTUP_RESEARCH_METHODOLOGY.referenceUrl,
    targetFields: [...STARTUP_RESEARCH_METHODOLOGY.targetFields],
    evidenceRoles: [...STARTUP_RESEARCH_METHODOLOGY.evidenceRoles]
  };
}

function isStartupResearchTargetField(fieldName = "") {
  return STARTUP_RESEARCH_METHODOLOGY.targetFields.includes(String(fieldName || "").trim());
}

module.exports = {
  STARTUP_RESEARCH_METHODOLOGY,
  buildStartupResearchFieldInstruction,
  buildStartupResearchPlanningInstruction,
  isStartupResearchTargetField,
  startupResearchMethodologySnapshot
};
