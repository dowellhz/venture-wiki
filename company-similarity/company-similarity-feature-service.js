"use strict";

const { stripMissingInfoText } = require("../shared/no-evidence-text.js");
const {
  detectProductLanes
} = require("./company-product-lane-service.js");
const {
  detectMarketLayers
} = require("./company-market-layer-service.js");

const STOP_TERMS = new Set([
  "公司", "企业", "提供", "主要", "核心", "业务", "产品", "服务", "平台", "技术",
  "以及", "通过", "面向", "包括", "相关", "进行", "用于", "支持", "客户", "市场",
  "一家", "研发", "设计", "工业", "来源", "收入", "领域", "解决方案", "应用",
  "人工智能", "ai", "推出", "场景", "覆盖", "全球", "国内", "功能", "体系",
  "用户", "来自", "海外", "增长", "演进", "第一", "2024", "2025", "2026",
  "融资", "最高", "纪录",
  "专注", "聚焦", "系列", "能力", "架构", "矩阵", "定位", "供应", "配套",
  "科技", "产业", "获得", "具备", "采用", "基础", "基于", "深度", "发布",
  "合作", "销售", "生产", "自主", "需求", "新型", "结构", "模式", "厂商",
  "终端", "解决", "方案", "最快", "机构",
  "国家", "领先", "超过", "专精", "重点", "国产", "量产", "头部", "获取",
  "效率", "阶段", "完成", "当前", "进入",
  "生成", "使用", "创作", "创造", "速度", "免费", "方式", "方面",
  "推动", "推进", "集团", "中国", "同时", "商业", "入选", "时代",
  "找到", "确认", "信息",
  "旗下", "过去", "美元", "fast",
  "数据", "长期", "学习", "验证", "试点", "切入", "入口",
  "福建省", "专家", "整体", "团队", "地位", "主流", "第二", "之一", "成功",
  "系统", "集成", "半导体", "广泛", "通用", "高性能", "认证", "宇宙",
  "兼容", "份额", "智能", "ip",
  "the", "and", "for", "with", "from", "company", "service", "platform", "technology",
  "analysis", "artificial"
]);

function buildCompanySimilarityFeatures(company = {}) {
  const rawCategories = company.directoryCategories || company.categories;
  const categories = normalizeCategories(rawCategories);
  const productLanes = detectProductLanes([
    company.sections?.核心业务,
    company.sections?.产品与服务,
    company.sections?.公司定位,
    company.companyIntroData?.products?.content,
    company.companyIntroData?.positioning?.content
  ]);
  return {
    categories,
    primaryCategory: resolvePrimaryCategory(rawCategories, company, categories),
    level1Categories: normalizeLevel1Categories(rawCategories),
    productTerms: tokenizeSimilarityFields([
      company.sections?.核心业务,
      company.sections?.产品与服务,
      company.sections?.公司定位,
      company.companyIntroData?.products?.content,
      company.companyIntroData?.positioning?.content
    ]),
    businessTerms: tokenizeSimilarityFields([
      company.sections?.商业模式,
      company.companyIntroData?.businessModel?.content
    ]),
    productLanes,
    marketLayers: detectMarketLayers(productLanes),
    stage: normalizeStage(company.stage
      || company.companyIntroData?.basicInfo?.公司阶段
      || company.sections?.公司阶段)
  };
}

function resolvePrimaryCategory(rawCategories = [], company = {}, normalizedCategories = []) {
  const hints = [
    company.sections?.投资领域,
    company.companyIntroData?.basicInfo?.投资领域
  ].map(normalizeCategoryHint).filter(Boolean);
  if (!hints.length) return normalizedCategories[0] || "";
  const ranked = (Array.isArray(rawCategories) ? rawCategories : []).map((item, index) => {
    const level1 = String(item?.level1 || "").trim();
    const level2 = String(item?.level2 || "").trim();
    const normalized = level1 && level2 ? `${level1} / ${level2}` : "";
    const hintPosition = Math.min(...hints.map((hint) => {
      const level1Position = hint.indexOf(normalizeCategoryHint(level1));
      const level2Position = hint.indexOf(normalizeCategoryHint(level2));
      return level1Position >= 0 && level2Position >= 0 ? Math.max(level1Position, level2Position) : Number.MAX_SAFE_INTEGER;
    }));
    return { normalized, hintPosition, index };
  }).filter((item) => item.normalized && item.hintPosition < Number.MAX_SAFE_INTEGER)
    .sort((left, right) => left.hintPosition - right.hintPosition || left.index - right.index);
  return ranked[0]?.normalized || normalizedCategories[0] || "";
}

function normalizeCategoryHint(value = "") {
  return String(value || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase();
}

function tokenizeSimilarityFields(values = []) {
  return tokenize(values
    .map((value) => stripMissingInfoText(value))
    .filter(Boolean)
    .join("\n"));
}

function normalizeCategories(value = []) {
  return Array.from(new Set((Array.isArray(value) ? value : [])
    .map((item) => {
      const level1 = String(item?.level1 || "").trim();
      const level2 = String(item?.level2 || "").trim();
      return level1 && level2 && level2 !== "未明确领域" ? `${level1} / ${level2}` : "";
    })
    .filter(Boolean)));
}

function normalizeLevel1Categories(value = []) {
  return Array.from(new Set((Array.isArray(value) ? value : [])
    .map((item) => String(item?.level1 || "").trim())
    .filter(Boolean)));
}

function tokenize(text = "") {
  const source = String(text || "").normalize("NFKC").toLowerCase();
  if (!source.trim()) return [];
  const terms = [];
  if (typeof Intl?.Segmenter === "function") {
    const segmenter = new Intl.Segmenter("zh-CN", { granularity: "word" });
    for (const segment of segmenter.segment(source)) {
      if (!segment.isWordLike) continue;
      terms.push(segment.segment);
    }
  } else {
    terms.push(...source.split(/[^\p{L}\p{N}]+/u));
  }
  return Array.from(new Set(terms
    .map((term) => term.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "").trim())
    .filter((term) => term.length >= 2
      && !/^[a-z]?\d+(?:\.\d+)*$/i.test(term)
      && !STOP_TERMS.has(term))));
}

function normalizeStage(value = "") {
  return String(value || "").replace(/\s+/g, "").trim().toLowerCase();
}

module.exports = {
  buildCompanySimilarityFeatures,
  resolvePrimaryCategory,
  tokenize
};
