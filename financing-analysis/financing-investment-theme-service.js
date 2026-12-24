"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const {
  buildUnavailableFinancingInvestmentThemeAnalysis,
  normalizeFinancingInvestmentThemeAnalysis
} = require("./financing-investment-theme-schema.js");
const {
  buildFinancingInvestmentThemePrompt
} = require("./financing-investment-theme-prompt.js");

function createFinancingInvestmentThemeService({
  structuredJsonModelService = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function analyzeThemes(input = {}, context = {}) {
    const events = Array.isArray(input.events) ? input.events.filter(Boolean) : [];
    const generatedAt = now();
    if (!events.length) {
      return Result.ok({
        analysis: {
          ...buildUnavailableFinancingInvestmentThemeAnalysis({
            reportKind: input.reportKind,
            variant: input.variant,
            events,
            warning: "当前报告没有可分析的融资事件",
            generatedAt
          }),
          status: "empty",
          warnings: []
        }
      });
    }
    if (!structuredJsonModelService?.generateJson) {
      return Result.ok({
        analysis: buildUnavailableFinancingInvestmentThemeAnalysis({
          reportKind: input.reportKind,
          variant: input.variant,
          events,
          warning: "投资主题结构化模型未配置，保留融资事实并跳过共性推断",
          generatedAt
        })
      });
    }
    await audit.record("financing.investment_theme.started", {
      actor: "financing-investment-theme",
      reportKind: input.reportKind || "weekly",
      variant: input.variant || "compare",
      eventCount: events.length
    }).catch(() => {});
    let generated;
    try {
      generated = await structuredJsonModelService.generateJson({
        label: "融资报告投资分析规划",
        operation: "financing_investment_analysis_planning",
        checkpointVersion: "financing-investment-analysis-v1",
        prompt: buildFinancingInvestmentThemePrompt({ ...input, events }),
        timeoutMs: 120000,
        maxTokens: 7000,
        maxAttempts: 2,
        temperature: 0,
        usageType: "投融资报告",
        auditMeta: {
          reportKind: input.reportKind || "weekly",
          variant: input.variant || "compare",
          from: input.from || "",
          to: input.to || "",
          eventCount: events.length
        }
      }, context);
    } catch (error) {
      generated = Result.fail(error);
    }
    if (!generated.ok) {
      const warning = `投资主题分析失败，保留融资事实并跳过共性推断：${generated.error || "结构化模型不可用"}`;
      await audit.record("financing.investment_theme.unavailable", {
        actor: "financing-investment-theme",
        reportKind: input.reportKind || "weekly",
        variant: input.variant || "compare",
        reason: generated.error || "结构化模型不可用"
      }).catch(() => {});
      return Result.ok({
        analysis: buildUnavailableFinancingInvestmentThemeAnalysis({
          reportKind: input.reportKind,
          variant: input.variant,
          events,
          warning,
          generatedAt
        }),
        warning
      });
    }
    const normalized = normalizeFinancingInvestmentThemeAnalysis(generated.value, {
      ...input,
      events,
      generatedAt
    });
    if (!normalized.ok) return normalized;
    await audit.record("financing.investment_theme.completed", {
      actor: "financing-investment-theme",
      reportKind: input.reportKind || "weekly",
      variant: input.variant || "compare",
      eventCount: events.length,
      insightCandidateCount: normalized.analysis.insightCandidates.length,
      themeCount: normalized.analysis.themes.length,
      warningCount: normalized.analysis.warnings.length,
      model: generated.model || ""
    }).catch(() => {});
    return Result.ok({
      analysis: normalized.analysis,
      model: generated.model || "",
      usage: generated.usage || {}
    });
  }

  return { analyzeThemes };
}

module.exports = {
  createFinancingInvestmentThemeService
};
