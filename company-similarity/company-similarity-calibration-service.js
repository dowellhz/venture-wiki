"use strict";

function calibrateMatchPercent({
  dimensions = {},
  matchedCategories = [],
  matchedLevel1Categories = [],
  productTerms = [],
  businessTerms = [],
  productEvidence = productTerms.length,
  businessEvidence = businessTerms.length,
  semanticFallback = false,
  competition = {},
  hasExactLaneEvidence = false,
  hasSharedProductLane = false
} = {}) {
  if (dimensions.industry === 1
    && dimensions.product === 1
    && dimensions.businessModel === 1
    && (hasExactLaneEvidence || competition.explicit)) return 100;
  const exactCategoryCount = matchedCategories.length;
  const parentCategoryCount = matchedLevel1Categories.length;
  const industryPoints = exactCategoryCount
    ? Math.min(42, 31 + exactCategoryCount * 7)
    : Math.min(14, parentCategoryCount * 7);
  const productPoints = scoreEvidenceCount(productEvidence, [0, 4, 10, 18, 25, 28]);
  const businessPoints = scoreEvidenceCount(businessEvidence, [0, 3, 7, 12]);
  const evidenceDiversityBonus = exactCategoryCount && productTerms.length && businessTerms.length ? 2 : 0;
  const competitionPoints = competition.mutual ? 35 : competition.explicit ? 25 : 0;
  const productLanePoints = hasSharedProductLane ? 10 : 0;
  const calibrated = industryPoints + productPoints + businessPoints
    + evidenceDiversityBonus + competitionPoints + productLanePoints;
  const ordinaryGateCap = semanticFallback
    ? 60
    : exactCategoryCount === 0
      ? 55
      : exactCategoryCount === 1 && businessEvidence === 0
        ? 65
        : exactCategoryCount === 1
          ? 75
          : 95;
  const evidenceGateCap = hasExactLaneEvidence ? ordinaryGateCap : Math.min(55, ordinaryGateCap);
  const gateCap = competition.mutual ? 95 : competition.explicit ? 85 : evidenceGateCap;
  const competitionFloor = competition.mutual ? 90 : competition.explicit ? 75 : 0;
  const productLaneFloor = hasSharedProductLane ? 65 : 0;
  const capped = Math.min(gateCap, calibrated);
  return Math.max(competitionFloor, productLaneFloor, Math.min(100, Math.round(capped / 5) * 5));
}

function scoreEvidenceCount(count, points) {
  const safeCount = Math.max(0, Number(count) || 0);
  const lowerIndex = Math.min(Math.floor(safeCount), points.length - 1);
  const upperIndex = Math.min(Math.ceil(safeCount), points.length - 1);
  const lower = points[lowerIndex] || 0;
  const upper = points[upperIndex] || lower;
  return lower + (upper - lower) * (safeCount - Math.floor(safeCount));
}

function classifyMatchLevel(matchPercent) {
  const percent = Number(matchPercent || 0);
  if (percent >= 80) return "high";
  if (percent >= 65) return "strong";
  if (percent >= 50) return "medium";
  return "exploratory";
}

module.exports = {
  calibrateMatchPercent,
  classifyMatchLevel
};
