"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  buildFinancingReportChartCandidates
} = require("./financing-report-chart-candidate-builder.js");

const DEFAULT_CHART_LIMIT = 2;
const REDUNDANT_DIMENSIONS = new Set(["amount_band", "disclosure"]);

function createFinancingReportChartPlanService({
  structuredJsonModelService = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function planCharts(input = {}, context = {}) {
    const candidates = buildFinancingReportChartCandidates(input.events, { variant: input.variant });
    const limit = Math.max(1, Math.min(3, Number(input.limit || DEFAULT_CHART_LIMIT) || DEFAULT_CHART_LIMIT));
    const base = {
      schemaVersion: 1,
      reportKind: input.reportKind === "monthly" ? "monthly" : "weekly",
      variant: String(input.variant || "compare"),
      generatedAt: now()
    };
    if (!candidates.length) {
      return Result.ok({ plan: { ...base, status: "empty", selectionMode: "none", selectedCandidateIds: [], charts: [], warnings: [] } });
    }
    if (!structuredJsonModelService?.generateJson) {
      return Result.ok({ plan: fallbackPlan(base, candidates, limit, "图表规划模型未配置，已按结构化质量评分自动选图。") });
    }

    await audit.record("financing.report_chart_plan.started", {
      actor: "financing-report-chart-plan",
      reportKind: base.reportKind,
      variant: base.variant,
      candidateCount: candidates.length
    }).catch(() => {});

    let generated;
    try {
      generated = await structuredJsonModelService.generateJson({
        label: "投融资报告图表规划",
        operation: "financing_report_chart_planning",
        checkpointVersion: "financing-report-chart-plan-v1",
        prompt: buildChartPlanningPrompt(input, candidates, limit),
        timeoutMs: 60000,
        maxTokens: 1200,
        maxAttempts: 2,
        temperature: 0,
        usageType: "投融资报告",
        auditMeta: {
          reportKind: base.reportKind,
          variant: base.variant,
          from: input.from || "",
          to: input.to || "",
          candidateCount: candidates.length
        }
      }, context);
    } catch (error) {
      generated = Result.fail(error);
    }
    if (!generated?.ok) {
      const warning = `AI 图表规划不可用，已按结构化质量评分自动选图：${generated?.error || "模型调用失败"}`;
      await audit.record("financing.report_chart_plan.unavailable", {
        actor: "financing-report-chart-plan",
        reportKind: base.reportKind,
        variant: base.variant,
        reason: generated?.error || "模型调用失败"
      }).catch(() => {});
      return Result.ok({ plan: fallbackPlan(base, candidates, limit, warning), warning });
    }

    const selected = selectCandidates(candidates, selectedIds(generated.value), limit);
    const usedAiSelection = selected.aiSelectedCount > 0;
    const warnings = usedAiSelection ? [] : ["AI 未返回有效候选图表，已按结构化质量评分自动选图。"];
    const plan = {
      ...base,
      status: usedAiSelection ? "generated" : "fallback",
      selectionMode: !usedAiSelection
        ? "fallback"
        : (selected.aiSelectedCount === selected.items.length ? "ai" : "hybrid"),
      selectedCandidateIds: selected.items.map((item) => item.id),
      charts: selected.items.map(toPersistedChart),
      warnings,
      model: generated.model || ""
    };
    await audit.record("financing.report_chart_plan.completed", {
      actor: "financing-report-chart-plan",
      reportKind: base.reportKind,
      variant: base.variant,
      selectedCandidateIds: plan.selectedCandidateIds,
      status: plan.status,
      model: plan.model
    }).catch(() => {});
    return Result.ok({ plan, model: plan.model, usage: generated.usage || {} });
  }

  return { planCharts };
}

function buildChartPlanningPrompt(input, candidates, limit) {
  const candidatePayload = candidates.map((candidate) => ({
    candidateId: candidate.id,
    dimension: candidate.dimension,
    title: candidate.title,
    categories: candidate.categories,
    values: candidate.series[0].values,
    sampleSize: candidate.evidence.sampleSize,
    caveats: candidate.caveats
  }));
  return [
    "你是面向投资者的投融资周报/月报图表编辑。",
    `请从候选中选择最多 ${limit} 张最能解释本期资本结构、且彼此不重复的图表。`,
    "只能返回已有 candidateId；禁止新增图表、修改数字、合并口径或推算输入未提供的数据。",
    "优先选择能支持投资判断的行业/技术层、地区、轮次结构；金额披露不足时降低金额图优先级。",
    "amount_band 与 disclosure 信息重叠，通常不要同时选择。",
    "输出 JSON：{\"selectedCharts\":[{\"candidateId\":\"...\",\"reason\":\"不超过40字\"}]}。",
    `报告类型：${input.reportKind || "weekly"}`,
    `报告变体：${input.variant || "compare"}`,
    `日期：${input.from || ""} 至 ${input.to || ""}`,
    `候选：${JSON.stringify(candidatePayload)}`
  ].join("\n");
}

function selectedIds(value = {}) {
  const items = Array.isArray(value?.selectedCharts)
    ? value.selectedCharts
    : (Array.isArray(value?.selectedCandidateIds) ? value.selectedCandidateIds : []);
  return items.map((item) => String(item?.candidateId || item || "").trim()).filter(Boolean);
}

function selectCandidates(candidates, requestedIds, limit) {
  const byId = new Map(candidates.map((item) => [item.id, item]));
  const requested = requestedIds.map((id) => byId.get(id)).filter(Boolean);
  const ranked = [...candidates].sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
  const items = pickNonRedundant([...requested, ...ranked], limit);
  return {
    items,
    aiSelectedCount: items.filter((item) => requested.includes(item)).length
  };
}

function pickNonRedundant(candidates, limit) {
  const selected = [];
  const seenIds = new Set();
  for (const candidate of candidates) {
    if (!candidate || seenIds.has(candidate.id)) continue;
    if (REDUNDANT_DIMENSIONS.has(candidate.dimension) && selected.some((item) => REDUNDANT_DIMENSIONS.has(item.dimension))) continue;
    selected.push(candidate);
    seenIds.add(candidate.id);
    if (selected.length >= limit) break;
  }
  return selected;
}

function fallbackPlan(base, candidates, limit, warning) {
  const selected = selectCandidates(candidates, [], limit).items;
  return {
    ...base,
    status: "fallback",
    selectionMode: "fallback",
    selectedCandidateIds: selected.map((item) => item.id),
    charts: selected.map(toPersistedChart),
    warnings: warning ? [warning] : []
  };
}

function toPersistedChart(candidate) {
  const { priority, ...chart } = candidate;
  void priority;
  return chart;
}

module.exports = { createFinancingReportChartPlanService };
