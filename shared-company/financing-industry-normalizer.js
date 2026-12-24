"use strict";

function normalizeFinancingIndustry(value = "") {
  const text = String(value || "").trim();
  if (!text) return "未分类";
  if (/^(?:US|USA|United States|海外|中国|CN)$/i.test(text)) return "未分类";
  if (/AI\s*基础设施|data center|datacenter|GPU|compute|inference/i.test(text)) return "AI 基础设施";
  if (/机器人|具身|robot/i.test(text)) return "AI / 机器人";
  if (/人工智能|AI|agent|llm|大模型|machine learning/i.test(text)) return "AI / 软件";
  if (/半导体|芯片|semiconductor|chip/i.test(text)) return "半导体 / 先进制造";
  if (/医疗|生物|医药|health|bio|pharma/i.test(text)) return "医疗健康 / 生命科学";
  if (/新能源|储能|能源|battery|energy/i.test(text)) return "新能源 / 气候科技";
  if (/制造|材料|manufacturing|material/i.test(text)) return "先进制造 / 新材料";
  return text.length > 24 ? text.slice(0, 24) : text;
}

module.exports = { normalizeFinancingIndustry };
