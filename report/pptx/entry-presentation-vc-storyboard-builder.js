"use strict";

const {
  VC_PRESENTATION_DESIGN_PLAYBOOK
} = require("./presentation-vc-design-playbook.js");
const {
  consolidatePresentationRiskSlides
} = require("./presentation-narrative-balance-service.js");

function composeVcStorySlides({ cover, aiSlides = [], sourceSlides = [], dataset = {}, maximum = 30 } = {}) {
  const balancedAiSlides = consolidatePresentationRiskSlides(aiSlides, {
    maximumRiskSlides: VC_PRESENTATION_DESIGN_PLAYBOOK.density.maximumRiskSlides,
    maximumBullets: VC_PRESENTATION_DESIGN_PLAYBOOK.density.maximumBullets
  });
  if (hasWeeklyEvents(dataset) && dataset.research?.mode) {
    return composeResearchWeeklyStory({
      cover,
      aiSlides: balancedAiSlides,
      sourceSlides,
      dataset,
      maximum
    });
  }
  if (hasWeeklyEvents(dataset) && !hasRichDataset(dataset)) {
    return composeSparseWeeklyStory({
      cover,
      aiSlides: balancedAiSlides,
      sourceSlides,
      dataset,
      maximum
    });
  }
  if (hasPresentationGrowth(dataset) && !hasRichDataset(dataset)) {
    const chartSlides = presentationVisuals(dataset)
      .slice(0, VC_PRESENTATION_DESIGN_PLAYBOOK.density.maximumCharts)
      .map(buildChartSlide);
    return appendSourcesWithinLimit(
      [cover, ...chartSlides, ...selectNarrativeSlides(balancedAiSlides)],
      sourceSlides,
      maximum
    );
  }
  if (!hasRichDataset(dataset)) {
    return [cover, ...balancedAiSlides, ...sourceSlides].filter(Boolean).slice(0, maximum);
  }
  const [marketSignal, dealFlow, investmentView] = VC_PRESENTATION_DESIGN_PLAYBOOK.narrative.sections;
  const density = VC_PRESENTATION_DESIGN_PLAYBOOK.density;
  const slides = [cover];
  slides.push(sectionSlide(marketSignal));
  slides.push(buildMetricsSlide(dataset));
  slides.push(...dataset.visuals.slice(0, density.maximumCharts).map(buildChartSlide));
  slides.push(sectionSlide(dealFlow));
  slides.push(...buildRegionTables(dataset));
  slides.push(...enrichDealSlides(
    balancedAiSlides.filter((slide) => slide.kind === "deal").slice(0, density.maximumDealSlides),
    dataset.events
  ));
  slides.push(sectionSlide(investmentView));
  slides.push(...selectNarrativeSlides(balancedAiSlides));
  return appendSourcesWithinLimit(slides, sourceSlides, maximum);
}

function composeResearchWeeklyStory({ cover, aiSlides, sourceSlides, dataset, maximum }) {
  const [marketSignal, dealFlow, investmentView] = VC_PRESENTATION_DESIGN_PLAYBOOK.narrative.sections;
  const density = VC_PRESENTATION_DESIGN_PLAYBOOK.density;
  const narrative = selectNarrativeSlides(aiSlides, density.maximumNarrativeSlides);
  const nonRiskNarrative = narrative.filter((slide) => slide.role !== "risk");
  const riskNarrative = narrative.filter((slide) => slide.role === "risk");
  const dealSlides = enrichDealSlides(
    aiSlides.filter((slide) => slide.kind === "deal").slice(0, density.maximumDealSlides),
    dataset.events
  );
  const slides = [
    cover,
    sectionSlide(investmentView),
    ...nonRiskNarrative,
    sectionSlide(marketSignal),
    buildMetricsSlide(dataset),
    ...presentationVisuals(dataset).slice(0, density.maximumCharts).map(buildChartSlide),
    sectionSlide(dealFlow),
    ...buildRegionTables(dataset),
    ...dealSlides,
    ...riskNarrative
  ];
  return appendSourcesWithinLimit(slides, sourceSlides, maximum);
}

function hasPresentationGrowth(dataset) {
  return presentationVisuals(dataset).length > 0;
}

function presentationVisuals(dataset = {}) {
  return (Array.isArray(dataset.visuals) ? dataset.visuals : []).filter((visual) => (
    Array.isArray(visual?.series)
    && visual.series.some((series) => Array.isArray(series?.values) && series.values.length >= 2)
  ));
}

function hasWeeklyEvents(dataset) {
  return dataset?.kind === "weekly-financing"
    && Array.isArray(dataset.events)
    && dataset.events.length > 0;
}

function hasRichDataset(dataset) {
  return dataset?.kind === "weekly-financing"
    && Array.isArray(dataset.events)
    && dataset.events.length >= 4
    && Array.isArray(dataset.visuals)
    && dataset.visuals.length >= 2;
}

function composeSparseWeeklyStory({ cover, aiSlides, sourceSlides, dataset, maximum }) {
  const density = VC_PRESENTATION_DESIGN_PLAYBOOK.density;
  const slides = [cover, buildMetricsSlide(dataset)];
  const comparisonVisual = dataset.visuals?.[0];
  if (comparisonVisual) slides.push(buildChartSlide(comparisonVisual));
  slides.push(...buildRegionTables(dataset));
  slides.push(...enrichDealSlides(
    aiSlides.filter((slide) => slide.kind === "deal")
      .slice(0, Math.min(2, density.maximumDealSlides)),
    dataset.events
  ));
  slides.push(...selectNarrativeSlides(aiSlides, density.maximumNarrativeSlides));
  return appendSourcesWithinLimit(slides, sourceSlides, maximum);
}

function sectionSlide(section) {
  return { kind: "section", ...section };
}

function buildMetricsSlide(dataset) {
  const summary = dataset.summary || {};
  const regionalLead = summary.overseasCount > summary.chinaCount ? "海外事件数领先" : "中国事件数不低于海外";
  return {
    kind: "metrics",
    kicker: "WEEKLY SNAPSHOT",
    title: `${summary.eventCount || dataset.events.length} 起交易构成本周市场底图`,
    takeaway: `${regionalLead}；金额披露率为 ${summary.disclosureRate || 0}%。`,
    metrics: dataset.metrics.slice(0, 4),
    evidenceSnippets: evidenceForFacts(dataset, summary.factIds),
    factIds: summary.factIds || []
  };
}

function buildChartSlide(visual) {
  return {
    kind: "chart",
    kicker: "MARKET STRUCTURE",
    title: visual.title,
    takeaway: visual.takeaway,
    chartType: visual.chartType,
    series: visual.series,
    colorRoles: visual.colorRoles || [],
    evidenceSnippets: [],
    factIds: visual.factIds || []
  };
}

function buildRegionTables(dataset) {
  return [
    buildRegionTable(dataset, "china", "中国交易：披露信息决定可比性", "china"),
    buildRegionTable(dataset, "overseas", "海外交易：轮次与方向呈现更分散", "overseas")
  ].filter(Boolean);
}

function buildRegionTable(dataset, region, title, colorRole) {
  const events = dataset.events.filter((event) => event.region === region).slice(0, 5);
  if (!events.length) return null;
  const disclosed = events.filter((event) => event.disclosed).length;
  return {
    kind: "table",
    kicker: region === "china" ? "CHINA DEALS" : "OVERSEAS DEALS",
    title,
    takeaway: `本页 ${events.length} 笔交易中，${disclosed} 笔披露金额。`,
    colorRole,
    headers: ["公司", "轮次", "金额", "核心方向"],
    rows: events.map((event) => [
      compactCell(event.company, 24),
      compactCell(event.round || "-", 16),
      compactCell(event.amountLabel || "未披露", 24),
      compactCell(event.direction || event.sector || "-", 34)
    ]),
    evidenceSnippets: events.flatMap((event) => event.evidenceSnippets).slice(0, 8),
    factIds: Array.from(new Set(events.flatMap((event) => event.factIds)))
  };
}

function enrichDealSlides(slides, events) {
  const byCompany = new Map(events.map((event) => [comparable(event.company), event]));
  return slides.map((slide) => {
    const event = byCompany.get(comparable(slide.company));
    if (!event) return slide;
    return {
      ...slide,
      round: slide.round || event.round,
      amount: slide.amount || event.amountLabel,
      region: event.region,
      colorRole: event.region === "china" ? "china" : "overseas",
      factIds: Array.from(new Set([...(slide.factIds || []), ...event.factIds]))
    };
  });
}

function selectNarrativeSlides(aiSlides, maximumOverride) {
  const narrative = aiSlides.filter((slide) => ["thesis", "bullets"].includes(slide.kind));
  const selected = [];
  const density = VC_PRESENTATION_DESIGN_PLAYBOOK.density;
  const maximum = Math.max(1, Number(maximumOverride) || density.maximumNarrativeSlides);
  const closingRisk = narrative.find((slide) => slide.role === "risk");
  const nonRiskMaximum = Math.max(0, maximum - (closingRisk ? 1 : 0));
  const roleLimits = {
    market: 1,
    trend: 1,
    implication: density.targetImplicationSlides,
    risk: density.maximumRiskSlides
  };
  for (const role of VC_PRESENTATION_DESIGN_PLAYBOOK.narrative.roleOrder.filter((value) => value !== "risk")) {
    const matches = narrative.filter((slide) => slide.role === role && !selected.includes(slide));
    selected.push(...matches.slice(0, Math.max(0, roleLimits[role] || 0)));
    if (selected.length >= nonRiskMaximum) break;
  }
  for (const slide of narrative.filter((item) => item.role !== "risk")) {
    if (selected.length >= nonRiskMaximum) break;
    if (!selected.includes(slide)) selected.push(slide);
  }
  if (closingRisk && selected.length < maximum) selected.push(closingRisk);
  return selected;
}

function appendSourcesWithinLimit(slides, sourceSlides, maximum) {
  const sources = sourceSlides.slice(0, 1);
  const contentBudget = Math.max(1, maximum - sources.length);
  return [...slides.slice(0, contentBudget), ...sources].slice(0, maximum);
}

function evidenceForFacts(dataset, factIds = []) {
  const allowed = new Set(factIds || []);
  return (dataset.facts || [])
    .filter((fact) => allowed.has(fact.id))
    .map((fact) => fact.evidenceSnippet)
    .filter(Boolean)
    .slice(0, 6);
}

function comparable(value) {
  return String(value || "").normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase();
}

function compactCell(value, maximum) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > maximum ? `${text.slice(0, maximum - 1)}…` : text;
}

module.exports = {
  composeVcStorySlides,
  hasPresentationGrowth,
  hasRichDataset
};
