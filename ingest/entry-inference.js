const { inferInvestmentField } = require("../company/public.js");

function normalizeType(type, templates) {
  return Object.hasOwn(templates, type) ? type : "";
}

function inferType(text) {
  const rules = [
    ["政策法规", ["政策", "法规", "监管", "通知", "备案", "许可证"]],
    ["人物", ["人物", "高管", "创始人", "CEO", "访谈", "任命", "离职"]],
    ["行业", ["行业", "市场规模", "产业链", "趋势", "主要玩家", "政策环境"]],
    ["公司", ["公司", "融资", "收入", "产品", "竞争对手", "商业模式"]]
  ];
  const hit = rules
    .map(([type, words]) => ({ type, score: words.reduce((sum, word) => sum + (text.includes(word) ? 1 : 0), 0) }))
    .sort((a, b) => b.score - a.score)[0];
  return hit.score > 0 ? hit.type : "内部项目";
}

function inferTitle(text, fileName, type, draftCount) {
  const companyMatch = text.match(/([\u4e00-\u9fa5A-Za-z0-9]{2,18})(公司|集团|智能|科技|机器人)/);
  const industryMatch = text.match(/([\u4e00-\u9fa5A-Za-z0-9]{2,18})(行业|产业|市场)/);
  if (type === "公司" && companyMatch) return companyMatch[0].replace(/(公司|集团)$/, "");
  if (type === "行业" && industryMatch) return industryMatch[0];
  if (fileName) return fileName.replace(/\.[^.]+$/, "");
  return `${type}资料 ${draftCount + 1}`;
}

function buildSections(type, text, deps) {
  const { templates, intakeRules, investmentFieldTaxonomy, normalizer } = deps;
  const summary = normalizer.summarize(text);
  return Object.fromEntries(templates[type].map((name, index) => {
    if (type === "公司" && name === "投资领域") {
      return [name, inferInvestmentField(text, investmentFieldTaxonomy, intakeRules)];
    }
    if (type === "公司" && index > 0) {
      return [name, ""];
    }
    const suffix = index === 0 ? summary : `当前来源未找到与「${name}」相关的可确认信息，需补充材料或人工核验。`;
    return [name, suffix];
  }));
}

module.exports = {
  normalizeType,
  inferType,
  inferTitle,
  buildSections
};
