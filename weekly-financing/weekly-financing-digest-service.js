"use strict";

const { normalizeDateWindow } = require("./weekly-financing-data-service.js");
const {
  buildEarlyStageThemes,
  buildIndustryGroups,
  buildInvestorActivity,
  buildThematicSections,
  rankIndustries
} = require("./weekly-financing-digest-analytics.js");
const {
  buildDigestTitle,
  buildSignalAlerts,
  buildTrendSnapshot
} = require("./weekly-financing-digest-signals.js");
const {
  compareKeyCompanyEvents,
  normalizeIndustry,
  selectEarlyStageEvents,
  selectKeyCompanies,
  selectTopAmountEvents
} = require("./weekly-financing-digest-selection.js");
const { filterHealthcareFinancingEvents } = require("../financing-analysis/public.js");
const { getWeeklyFinancingVariant } = require("./weekly-financing-variant-registry.js");
const {
  normalizeReportRegion,
  normalizeReportVariant,
  normalizeWeeklyEventRegion
} = require("./weekly-financing-region.js");

function buildWeeklyDigest(events = [], options = {}) {
  const window = normalizeDateWindow(options);
  let variant = normalizeReportVariant(options.variant || options.reportVariant || options.region);
  const inputEvents = Array.isArray(events) ? events.filter(Boolean).map(normalizeWeeklyEventRegion) : [];
  const safeEvents = variant === "healthcare" ? filterHealthcareFinancingEvents(inputEvents) : inputEvents;
  const backfillEvents = safeEvents.filter((event) => event.isBackfill);
  const cnEvents = safeEvents.filter((event) => event.region === "CN");
  const overseasEvents = safeEvents.filter((event) => event.region === "OVERSEAS");
  variant = resolveSingleRegionVariant(variant, { cnEvents, overseasEvents });
  const region = ["compare", "healthcare", "ai"].includes(variant) ? normalizeReportRegion(options.region) : variant;
  const overseasTopAmountEvents = selectTopAmountEvents(overseasEvents, {
    limit: Number(options.topAmountLimit || 10) || 10
  });
  const cnTopAmountEvents = selectTopAmountEvents(cnEvents, {
    limit: Number(options.topAmountLimit || 10) || 10
  });
  const overseasEarlyStageEvents = selectEarlyStageEvents(overseasEvents, {
    limit: Number(options.earlyStageLimit || 10) || 10
  });
  const cnEarlyStageEvents = selectEarlyStageEvents(cnEvents, {
    limit: Number(options.earlyStageLimit || 10) || 10
  });
  const topAmountEvents = [...overseasTopAmountEvents, ...cnTopAmountEvents];
  const earlyStageEvents = [...overseasEarlyStageEvents, ...cnEarlyStageEvents];
  const industryGroups = buildIndustryGroups(safeEvents);
  const keyCompanies = selectKeyCompanies(safeEvents, {
    limit: Number(options.keyCompanies || options.keyCompanyLimit || 8) || 8
  });
  const topIndustries = rankIndustries(safeEvents).slice(0, 5);
  const thematicSections = buildThematicSections(safeEvents, { variant });
  const investorActivity = buildInvestorActivity(safeEvents, { variant });
  const earlyStageThemes = buildEarlyStageThemes(earlyStageEvents, { variant });
  const trendSnapshot = buildTrendSnapshot(safeEvents, {
    variant,
    region,
    from: window.fromDate,
    to: window.toDate,
    topIndustries,
    investorActivity,
    earlyStageEvents
  });
  const signalAlerts = buildSignalAlerts(safeEvents, {
    variant,
    region,
    topIndustries,
    investorActivity,
    earlyStageThemes
  });
  const title = buildDigestTitle(topIndustries, { variant, from: window.fromDate, to: window.toDate });
  return {
    id: buildDigestId(variant, window),
    variant,
    region,
    from: window.fromDate,
    to: window.toDate,
    title,
    subject: `${title}（${window.fromDate} 至 ${window.toDate}）`,
    preheader: buildDigestPreheader(variant),
    reportPeriod: {
      kind: "weekly",
      from: window.fromDate,
      to: window.toDate,
      variant,
      region
    },
    summaryBullets: buildSummaryBullets({
      events: safeEvents,
      backfillEvents,
      cnEvents,
      overseasEvents,
      topIndustries,
      overseasTopAmountEvents,
      cnTopAmountEvents,
      overseasEarlyStageEvents,
      cnEarlyStageEvents,
      variant
    }),
    keyCompanies,
    topAmountEvents,
    earlyStageEvents,
    overseasTopAmountEvents,
    cnTopAmountEvents,
    overseasEarlyStageEvents,
    cnEarlyStageEvents,
    cnEvents,
    overseasEvents,
    backfillEvents,
    industryGroups,
    thematicSections,
    investorActivity,
    earlyStageThemes,
    trendSnapshot,
    signalAlerts,
    generatedAt: (options.now instanceof Date ? options.now : new Date()).toISOString()
  };
}

function resolveSingleRegionVariant(variant = "compare", { cnEvents = [], overseasEvents = [] } = {}) {
  if (variant !== "compare") return variant;
  if (cnEvents.length && !overseasEvents.length) return "cn";
  if (overseasEvents.length && !cnEvents.length) return "overseas";
  return variant;
}

function buildDigestId(variant = "compare", window = {}) {
  const prefix = `weekly_${getWeeklyFinancingVariant(variant).key}_financing`;
  return `${prefix}_${window.fromDate}_${window.toDate}`;
}

function buildDigestPreheader(variant = "compare") {
  return getWeeklyFinancingVariant(variant).preheader;
}

function buildSummaryBullets({
  events = [],
  backfillEvents = [],
  cnEvents = [],
  overseasEvents = [],
  topIndustries = [],
  overseasTopAmountEvents = [],
  cnTopAmountEvents = [],
  overseasEarlyStageEvents = [],
  cnEarlyStageEvents = [],
  variant = "compare"
} = {}) {
  if (!events.length && !backfillEvents.length) {
    if (variant === "overseas") return ["本周暂无足够来源支撑的海外融资事件，建议检查 海外雷达运行状态或扩大日期范围。"];
    if (variant === "cn") return ["本周暂无足够来源支撑的中国融资事件，建议检查融资雷达运行状态或扩大日期范围。"];
    if (variant === "healthcare") return ["本周暂无足够来源支撑的国内与海外医疗健康融资事件，建议检查国内与海外雷达医疗方向覆盖或扩大日期范围。"];
    if (variant === "ai") return ["本周暂无高置信度 AI 主营公司融资事件；结构化分类 warning 和排除原因已保留，可检查雷达覆盖或扩大日期范围。"];
    return ["本周暂无足够来源支撑的国内与海外融资事件，建议检查融资雷达运行状态或扩大日期范围。"];
  }
  const industriesText = topIndustries.slice(0, 4).map((item) => item.name).join("、") || "AI、机器人、生命科学等方向";
  const allEvents = events;
  const disclosedCount = allEvents.filter((event) => event.financingAmount && !/未披露|undisclosed|unknown/i.test(event.financingAmount)).length;
  const publishedCount = allEvents.filter((event) => event.status === "published").length;
  if (variant === "overseas") {
    const bullets = [
      `本周共跟踪到 ${overseasEvents.length} 起值得关注的海外融资事件。`,
      `报告分为两个公司池：海外大额融资 ${overseasTopAmountEvents.length} 家、海外 Seed/A 轮 ${overseasEarlyStageEvents.length} 家。`,
      `${industriesText} 是本周海外融资中出现频率较高的方向。`,
      `${publishedCount} 起事件已关联到已发布公司条目，${disclosedCount} 起披露了融资金额。`
    ];
    if (backfillEvents.length) bullets.push(`本周海外融资事件不足 10 条，已从非手工 海外公司记录中补充 ${backfillEvents.length} 条。`);
    return bullets;
  }
  if (variant === "cn") {
    const bullets = [
      `本周共跟踪到 ${cnEvents.length} 起值得关注的中国融资事件。`,
      `报告分为两个公司池：中国大额融资 ${cnTopAmountEvents.length} 家、中国 Seed/A 轮 ${cnEarlyStageEvents.length} 家。`,
      `${industriesText} 是本周中国融资中出现频率较高的方向。`,
      `${publishedCount} 起事件已关联到已发布公司条目，${disclosedCount} 起披露了融资金额。`
    ];
    if (backfillEvents.length) bullets.push(`本周中国融资事件不足 10 条，已补充 ${backfillEvents.length} 条。`);
    return bullets;
  }
  if (variant === "healthcare") {
    const bullets = [
      `本周共跟踪到 ${events.length} 起医疗健康相关融资事件${formatHealthcareRegionBreakdown(cnEvents.length, overseasEvents.length)}。`,
      `医疗公司池包括${formatHealthcarePools({
        cnTopAmountEvents,
        overseasTopAmountEvents,
        cnEarlyStageEvents,
        overseasEarlyStageEvents
      })}。`,
      `${industriesText} 是本周医疗健康融资中出现频率较高的细分方向。`,
      `${publishedCount} 起事件已关联到已发布公司条目，${disclosedCount} 起披露了融资金额。`
    ];
    if (backfillEvents.length) bullets.push(`本周医疗融资事件不足 10 条，已从最近入库海外医疗公司中补充 ${backfillEvents.length} 条。`);
    return bullets;
  }
  if (variant === "ai") {
    const layers = countAiLayers(events);
    const bullets = [
      `本周共确认 ${events.length} 起 AI 主营公司融资事件${formatHealthcareRegionBreakdown(cnEvents.length, overseasEvents.length)}。`,
      `AI 公司池包括中国大额 ${cnTopAmountEvents.length} 家、海外大额 ${overseasTopAmountEvents.length} 家、中国早期 ${cnEarlyStageEvents.length} 家、海外早期 ${overseasEarlyStageEvents.length} 家。`,
      `${formatAiLayerSummary(layers)} 是本周事件池中的主要技术与产品层信号。`,
      `${publishedCount} 起事件已关联到已发布公司条目，${disclosedCount} 起披露了融资金额。`
    ];
    if (backfillEvents.length) bullets.push(`本周 AI 融资事件不足 10 条，已从最近入库且通过 AI 主题分类的海外公司中补充 ${backfillEvents.length} 条。`);
    return bullets;
  }
  const bullets = [
    `本周共跟踪到 ${events.length} 起值得关注的国内与海外融资事件，其中国内 ${cnEvents.length} 起，海外 ${overseasEvents.length} 起。`,
    `报告分为四个公司池：海外大额 ${overseasTopAmountEvents.length} 家、中国大额 ${cnTopAmountEvents.length} 家、海外 Seed/A 轮 ${overseasEarlyStageEvents.length} 家、中国 Seed/A 轮 ${cnEarlyStageEvents.length} 家。`,
    `${industriesText} 是本周出现频率较高的方向。`,
    `${publishedCount} 起事件已关联到已发布公司条目，${disclosedCount} 起披露了融资金额。`
  ];
  if (backfillEvents.length) bullets.push(`本周海外融资事件不足 10 条，已从非手工 海外公司记录中补充 ${backfillEvents.length} 条；中国侧只使用中文融资雷达入库结果。`);
  return bullets;
}

function countAiLayers(events = []) {
  return events.reduce((counts, event) => {
    const layer = String(event.topicClassification?.layer || "待细分").trim() || "待细分";
    counts[layer] = (counts[layer] || 0) + 1;
    return counts;
  }, {});
}

function formatAiLayerSummary(counts = {}) {
  const labels = {
    model: "基础模型",
    infrastructure: "AI 基础设施",
    agent: "AI Agent",
    application: "AI 原生应用",
    embodied: "具身智能",
    "待细分": "待细分方向"
  };
  const ranked = Object.entries(counts)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([key, count]) => `${labels[key] || key}（${count} 起）`);
  return ranked.join("、") || "模型、基础设施与应用层";
}

function formatHealthcareRegionBreakdown(cnCount = 0, overseasCount = 0) {
  if (cnCount && overseasCount) return `，其中国内 ${cnCount} 起，海外 ${overseasCount} 起`;
  if (cnCount) return "，均为中国事件";
  if (overseasCount) return "，均为海外事件";
  return "";
}

function formatHealthcarePools({
  cnTopAmountEvents = [],
  overseasTopAmountEvents = [],
  cnEarlyStageEvents = [],
  overseasEarlyStageEvents = []
} = {}) {
  const pools = [];
  if (cnTopAmountEvents.length) pools.push(`中国大额融资 ${cnTopAmountEvents.length} 家`);
  if (overseasTopAmountEvents.length) pools.push(`海外大额融资 ${overseasTopAmountEvents.length} 家`);
  if (cnEarlyStageEvents.length) pools.push(`中国早期 ${cnEarlyStageEvents.length} 家`);
  if (overseasEarlyStageEvents.length) pools.push(`海外早期 ${overseasEarlyStageEvents.length} 家`);
  return pools.length ? pools.join("、") : "暂无可稳定分池的医疗公司";
}

module.exports = {
  buildWeeklyDigest,
  selectKeyCompanies,
  selectTopAmountEvents,
  selectEarlyStageEvents,
  buildIndustryGroups,
  rankIndustries,
  normalizeIndustry,
  compareKeyCompanyEvents
};
