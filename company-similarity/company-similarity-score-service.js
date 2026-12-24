"use strict";

const {
  detectCompanyCompetitionSignal
} = require("./company-competition-signal-service.js");
const {
  findSharedProductLanes,
  hasPreciseSharedCategory
} = require("./company-product-lane-service.js");
const {
  calibrateMatchPercent,
  classifyMatchLevel
} = require("./company-similarity-calibration-service.js");
const {
  areMarketLayersCompatible
} = require("./company-market-layer-service.js");

const {
  buildCompanySimilarityFeatures,
  resolvePrimaryCategory,
  tokenize
} = require("./company-similarity-feature-service.js");

const DIMENSION_WEIGHTS = Object.freeze({
  industry: 0.5,
  product: 0.3,
  businessModel: 0.2,
  stage: 0
});

const GENERIC_EVIDENCE_TERMS = new Set([
  "加速", "推理", "训练", "计算", "模型", "软件", "硬件", "集群", "节点",
  "中心", "优势", "达到", "先进", "实现", "政务", "中小企业", "金融", "消费"
]);

function rankSimilarCompanies(target = {}, candidates = [], options = {}) {
  const limit = Math.max(1, Math.min(10, Number(options.limit || 5)));
  const threshold = clamp(Number(options.threshold || 0.28), 0, 1);
  const targetFeatures = buildCompanySimilarityFeatures(target);
  if (!assessCompanySimilarityData(targetFeatures).ready) return [];
  const featureCorpus = [
    targetFeatures,
    ...(Array.isArray(candidates) ? candidates : [])
      .filter((candidate) => candidate?.id && candidate.id !== target?.id)
      .map(buildCompanySimilarityFeatures)
  ];
  const termWeights = buildCorpusTermWeights(featureCorpus);
  return (Array.isArray(candidates) ? candidates : [])
    .filter((candidate) => candidate?.id && candidate.id !== target?.id)
    .map((candidate) => scoreCompanySimilarity(target, candidate, { termWeights }))
    .filter((result) => result.eligible && (result.competition.explicit || result.score >= threshold))
    .sort((left, right) => right.competition.strength - left.competition.strength
      || right.matchPercent - left.matchPercent
      || right.score - left.score
      || right.dimensions.stage - left.dimensions.stage
      || String(left.company.title || "").localeCompare(String(right.company.title || ""), "zh-Hans-CN"))
    .slice(0, limit);
}

function scoreCompanySimilarity(target = {}, candidate = {}, options = {}) {
  const targetFeatures = buildCompanySimilarityFeatures(target);
  const candidateFeatures = buildCompanySimilarityFeatures(candidate);
  const competition = detectCompanyCompetitionSignal(target, candidate);
  const matchedCategories = intersect(targetFeatures.categories, candidateFeatures.categories);
  const matchedLevel1Categories = intersect(targetFeatures.level1Categories, candidateFeatures.level1Categories);
  const sharedProductLanes = findSharedProductLanes(
    targetFeatures.productLanes,
    candidateFeatures.productLanes
  );
  const strongSharedProductLanes = sharedProductLanes.filter((lane) => lane.strong);
  const marketLayersCompatible = areMarketLayersCompatible(
    targetFeatures.marketLayers,
    candidateFeatures.marketLayers
  );
  const hasSharedProductLane = strongSharedProductLanes.length > 0;
  const hasExactLaneEvidence = hasSharedProductLane
    || (marketLayersCompatible && hasPreciseSharedCategory(matchedCategories));
  const industry = scoreIndustrySimilarity(targetFeatures, candidateFeatures);
  const productTerms = sortTermsByWeight(
    intersect(targetFeatures.productTerms, candidateFeatures.productTerms),
    options.termWeights?.product
  );
  const productEvidence = weightedEvidenceCount(productTerms, options.termWeights?.product);
  const product = sharedTermScore(productTerms, 4, options.termWeights?.product);
  const businessTerms = sortTermsByWeight(
    intersect(targetFeatures.businessTerms, candidateFeatures.businessTerms),
    options.termWeights?.business
  );
  const businessEvidence = weightedEvidenceCount(businessTerms, options.termWeights?.business);
  const businessModel = sharedTermScore(businessTerms, 3, options.termWeights?.business);
  const hasCategoryData = targetFeatures.categories.length > 0 && candidateFeatures.categories.length > 0;
  const hasSharedCategory = matchedCategories.length > 0;
  const samePrimaryCategory = Boolean(
    targetFeatures.primaryCategory
    && targetFeatures.primaryCategory === candidateFeatures.primaryCategory
  );
  const specificProductTermCount = productTerms.filter(isSpecificEvidenceTerm).length;
  const strongProductMatch = specificProductTermCount >= 4;
  const strongBusinessMatch = businessEvidence >= 1.5;
  const semanticFallback = !hasCategoryData && strongProductMatch && strongBusinessMatch;
  const eligible = competition.explicit
    || (marketLayersCompatible && hasSharedProductLane && hasSharedCategory)
    || (marketLayersCompatible && hasExactLaneEvidence && samePrimaryCategory
      && hasSharedCategory && (productEvidence >= 1.5 || strongBusinessMatch))
    || (marketLayersCompatible && hasExactLaneEvidence && hasSharedCategory && strongProductMatch)
    || (marketLayersCompatible && hasSharedProductLane && semanticFallback);
  const sameStage = Boolean(targetFeatures.stage && targetFeatures.stage === candidateFeatures.stage);
  const stage = sameStage ? 1 : 0;
  const score = roundScore(
    industry * DIMENSION_WEIGHTS.industry
    + product * DIMENSION_WEIGHTS.product
    + businessModel * DIMENSION_WEIGHTS.businessModel
    + stage * DIMENSION_WEIGHTS.stage
  );
  const rawScorePercent = Math.round(score * 100);
  const matchPercent = calibrateMatchPercent({
    dimensions: { industry, product, businessModel, stage },
    matchedCategories,
    matchedLevel1Categories,
    productTerms,
    businessTerms,
    productEvidence,
    businessEvidence,
    semanticFallback,
    competition,
    hasExactLaneEvidence,
    hasSharedProductLane
  });
  const reasons = buildReasons({
    matchedCategories,
    matchedLevel1Categories,
    productTerms: productTerms.filter(isSpecificEvidenceTerm),
    businessTerms: businessTerms.filter(isSpecificEvidenceTerm),
    sameStage: stage > 0,
    stage: targetFeatures.stage,
    semanticFallback,
    competition,
    sharedProductLanes: strongSharedProductLanes
  });
  return {
    company: {
      id: candidate.id || "",
      title: candidate.title || "",
      summary: candidate.summary || "",
      stage: candidateFeatures.stage,
      categories: candidateFeatures.categories
    },
    score,
    rawScorePercent,
    matchPercent,
    scorePercent: matchPercent,
    matchLevel: classifyMatchLevel(matchPercent),
    eligible,
    competition,
    dimensions: {
      industry: roundScore(industry),
      product: roundScore(product),
      businessModel: roundScore(businessModel),
      stage: roundScore(stage),
      competition: roundScore(competition.strength)
    },
    reasons
  };
}

function intersect(left = [], right = []) {
  const rightSet = new Set(right);
  return left.filter((value) => rightSet.has(value));
}

function jaccard(left = [], right = []) {
  if (!left.length || !right.length) return 0;
  const intersection = intersect(left, right).length;
  const union = new Set([...left, ...right]).size;
  return union ? intersection / union : 0;
}

function scoreIndustrySimilarity(targetFeatures = {}, candidateFeatures = {}) {
  const exact = jaccard(targetFeatures.categories, candidateFeatures.categories);
  const parent = jaccard(targetFeatures.level1Categories, candidateFeatures.level1Categories);
  return exact * 0.7 + parent * 0.3;
}

function sharedTermScore(matches = [], fullScoreCount = 4, weights = null) {
  if (!matches.length) return 0;
  return Math.min(1, weightedEvidenceCount(matches, weights) / Math.max(1, fullScoreCount));
}

function buildCorpusTermWeights(features = []) {
  return {
    product: buildDimensionTermWeights(features, "productTerms"),
    business: buildDimensionTermWeights(features, "businessTerms")
  };
}

function buildDimensionTermWeights(features = [], field) {
  const documents = (Array.isArray(features) ? features : [])
    .map((item) => Array.from(new Set(Array.isArray(item?.[field]) ? item[field] : [])));
  const documentCount = documents.length;
  if (!documentCount) return {};
  const frequencies = new Map();
  documents.forEach((terms) => terms.forEach((term) => {
    frequencies.set(term, (frequencies.get(term) || 0) + 1);
  }));
  const maximumIdf = Math.log(documentCount + 1) + 1;
  return Object.fromEntries(Array.from(frequencies.entries()).map(([term, frequency]) => {
    const idf = Math.log((documentCount + 1) / (frequency + 1)) + 1;
    const specificity = idf / maximumIdf;
    return [term, roundScore(0.35 + specificity * 0.9)];
  }));
}

function weightedEvidenceCount(terms = [], weights = null) {
  return terms.reduce((sum, term) => sum + effectiveTermWeight(term, weights), 0);
}

function sortTermsByWeight(terms = [], weights = null) {
  return [...terms].sort((left, right) => (
    effectiveTermWeight(right, weights) - effectiveTermWeight(left, weights)
    || String(left).localeCompare(String(right), "zh-Hans-CN")
  ));
}

function effectiveTermWeight(term, weights = null) {
  const baseWeight = Number(weights?.[term] || 1);
  return isSpecificEvidenceTerm(term) ? baseWeight : baseWeight * 0.15;
}

function isSpecificEvidenceTerm(term) {
  return !GENERIC_EVIDENCE_TERMS.has(String(term || ""));
}

function buildReasons({
  matchedCategories,
  matchedLevel1Categories,
  productTerms,
  businessTerms,
  sameStage,
  stage,
  semanticFallback,
  competition = {},
  sharedProductLanes = []
}) {
  const reasons = [];
  if (competition.explicit) reasons.push({
    dimension: "competition",
    label: competition.mutual ? "双方资料均明确为竞争对手" : "一方资料明确列为竞争对手",
    matches: competition.matchedAliases || []
  });
  if (sharedProductLanes.length) reasons.push({
    dimension: "productLane",
    label: `精确子赛道：${sharedProductLanes.map((lane) => lane.label).join("、")}`,
    matches: sharedProductLanes.map((lane) => lane.label)
  });
  if (matchedCategories.length) reasons.push({
    dimension: "industry",
    label: `共同领域：${matchedCategories.slice(0, 2).join("、")}`,
    matches: matchedCategories.slice(0, 2)
  });
  else if (matchedLevel1Categories.length) reasons.push({
    dimension: "industry",
    label: `同属行业：${matchedLevel1Categories.slice(0, 2).join("、")}`,
    matches: matchedLevel1Categories.slice(0, 2)
  });
  if (productTerms.length) reasons.push({
    dimension: "product",
    label: `产品/技术重合：${productTerms.slice(0, 4).join("、")}`,
    matches: productTerms.slice(0, 4)
  });
  if (businessTerms.length) reasons.push({
    dimension: "businessModel",
    label: `商业模式重合：${businessTerms.slice(0, 3).join("、")}`,
    matches: businessTerms.slice(0, 3)
  });
  if (sameStage) reasons.push({
    dimension: "stage",
    label: `公司阶段相近：${stage}`,
    matches: [stage]
  });
  if (semanticFallback) reasons.push({
    dimension: "semanticFallback",
    label: "分类待补，按产品与商业模式的强重合推荐",
    matches: []
  });
  return reasons;
}

function assessCompanySimilarityData(features = {}) {
  const hasCategory = Array.isArray(features.categories) && features.categories.length > 0;
  const productTermCount = Array.isArray(features.productTerms) ? features.productTerms.length : 0;
  const businessTermCount = Array.isArray(features.businessTerms) ? features.businessTerms.length : 0;
  const ready = (hasCategory && productTermCount >= 2)
    || (!hasCategory && productTermCount >= 4 && businessTermCount >= 2);
  const missingFields = [];
  if (!hasCategory) missingFields.push("行业分类");
  if (productTermCount < 2) missingFields.push("核心业务或产品与服务");
  if (!ready && businessTermCount < 2) missingFields.push("商业模式");
  return { ready, missingFields };
}

function roundScore(value) {
  return Math.round(clamp(Number(value || 0), 0, 1) * 1000) / 1000;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

module.exports = {
  DIMENSION_WEIGHTS,
  assessCompanySimilarityData,
  buildCorpusTermWeights,
  buildCompanySimilarityFeatures,
  calibrateMatchPercent,
  classifyMatchLevel,
  rankSimilarCompanies,
  resolvePrimaryCategory,
  scoreCompanySimilarity,
  tokenize
};
