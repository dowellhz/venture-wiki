"use strict";

const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { isRetryableModelError } = require("../shared/model-error-policy.js");
const { createProspectusOdrProgressReporter } = require("./prospectus-analysis-progress-service.js");
const {
  PROSPECTUS_MODULE_OUTPUT_VERSION,
  describeProspectusModuleOutput,
  normalizeProspectusAnalysisModule
} = require("./prospectus-analysis-module-contract.js");

const PROSPECTUS_SYNTHESIS_LIMITS = Object.freeze({
  timeoutMs: 240000,
  maxAttempts: 2,
  maxTokens: 12000
});

const PROSPECTUS_MODULE_LIMITS = Object.freeze({
  timeoutMs: 210000,
  maxAttempts: 2,
  maxTokens: 7000,
  concurrency: 2
});

const BOUNDED_ODR_CONFIG = Object.freeze({
  configurable: Object.freeze({
    search_api: "none",
    max_concurrent_research_units: 1,
    max_researcher_iterations: 1,
    max_react_tool_calls: 1,
    final_report_model_max_tokens: PROSPECTUS_SYNTHESIS_LIMITS.maxTokens
  })
});

function createProspectusReportGenerationService({
  textModelService = null,
  structuredJsonModelService = null,
  openDeepResearchClient = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString(),
  limits = PROSPECTUS_SYNTHESIS_LIMITS
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const synthesisLimits = { ...PROSPECTUS_SYNTHESIS_LIMITS, ...(limits || {}) };
  const generateAnalysisModule = (module, metadata, moduleLimits, context) =>
    generateProspectusAnalysisModule({
      structuredJsonModelService,
      textModelService
    }, module, metadata, moduleLimits, context);

  function isEnabled() {
    return Boolean(textModelService?.isEnabled?.() || openDeepResearchClient?.isEnabled?.());
  }

  async function generateReport(input = {}, context = {}) {
    const prompt = String(input.prompt || "").trim();
    if (!prompt) return Result.fail("招股书报告综合 prompt 不能为空");
    if (!isEnabled()) return Result.fail("招股书报告生成服务未启用");
    const metadata = input.metadata || {};
    const activeLimits = { ...synthesisLimits, ...(input.limits || {}) };
    const startedAtMs = timestampMs(now());
    const directEnabled = Boolean(textModelService?.isEnabled?.());
    const directMethod = input.mode === "deep_synthesis" ? "sectional_deep_synthesis" : "single_text_model";
    if (input.mode === "deep_synthesis" && !directEnabled) {
      return Result.fail("深度报告综合要求文本模型可用，禁止降级为简版报告");
    }
    reportSynthesisProgress(context, {
      status: "running",
      message: directEnabled ? "正在基于已核验证据生成招股书解读。" : "正在执行受限招股书成稿降级。",
      detail: directEnabled ? "采用单次文本综合，不再执行二次搜索。" : "文本模型不可用；ODR 降级关闭搜索并限制为单轮研究。",
      monitor: buildSynthesisMonitor({
        method: directEnabled ? directMethod : "bounded_odr_fallback",
        inputChars: prompt.length,
        maxTokens: activeLimits.maxTokens,
        timeoutSeconds: Math.round(activeLimits.timeoutMs / 1000),
        retryMaxAttempts: activeLimits.maxAttempts,
        fallbackUsed: !directEnabled
      })
    });

    if (directEnabled) {
      const generated = await textModelService.generateText({
        label: "招股书证据综合成稿",
        operation: "prospectus_report_synthesis",
        usageType: "入库生成",
        timeoutMs: activeLimits.timeoutMs,
        maxAttempts: activeLimits.maxAttempts,
        maxTokens: activeLimits.maxTokens,
        temperature: 0.1,
        auditMeta: { companyName: metadata.companyName || "", mode: directMethod },
        messages: [
          {
            role: "system",
            content: "你是 IPO 招股书报告综合器。只能根据用户给出的招股书页码证据、结构化尽调档案和外部来源清单写作；不得搜索、不得调用工具、不得新增来源。严格遵守用户给出的事实政策，输出 Markdown 报告正文。"
          },
          { role: "user", content: prompt }
        ]
      }, context);
      if (generated.ok) {
        const completed = await completeReport({
          report: stripMarkdownFence(generated.text),
          model: generated.model || "",
          method: directMethod,
          metadata,
          prompt,
          startedAtMs,
          now,
          context,
          audit
        });
        if (completed.ok) return completed;
      }
      const failureReason = generated.ok ? "文本模型仅返回了 Markdown 围栏" : generated.error;
      if (input.mode === "deep_synthesis") {
        await audit.record("industry.prospectus.report_synthesis.failed", {
          companyName: metadata.companyName || "",
          method: directMethod,
          elapsedSeconds: elapsedSeconds(startedAtMs, now()),
          reason: failureReason || "深度报告综合失败"
        });
        return Result.fail(failureReason || "深度报告综合失败");
      }
      await audit.record("industry.prospectus.report_synthesis.fallback", {
        companyName: metadata.companyName || "",
        failedMethod: directMethod,
        fallbackMethod: "bounded_odr_fallback",
        reason: failureReason || "单次文本综合失败"
      });
      reportSynthesisProgress(context, {
        status: "warning",
        message: "单次文本综合失败，正在使用受限降级生成。",
        detail: `${failureReason || "模型未返回有效正文"}；降级流程关闭搜索并限制为单轮研究。`,
        monitor: buildSynthesisMonitor({
          method: "bounded_odr_fallback",
          inputChars: prompt.length,
          maxTokens: activeLimits.maxTokens,
          fallbackUsed: true,
          elapsedSeconds: elapsedSeconds(startedAtMs, now())
        })
      });
    }

    if (!openDeepResearchClient?.isEnabled?.()) {
      reportSynthesisProgress(context, {
        status: "failed",
        message: "招股书报告综合失败。",
        detail: "单次文本综合失败，且受限 ODR 降级未启用。",
        monitor: buildSynthesisMonitor({
          method: "single_text_model",
          inputChars: prompt.length,
          failed: true,
          elapsedSeconds: elapsedSeconds(startedAtMs, now())
        })
      });
      return Result.fail("单次文本综合不可用，且受限 ODR 降级未启用");
    }
    try {
      const progress = createProspectusOdrProgressReporter({
        reportProgress: context.reportProgress,
        stage: "prospectus-analysis",
        stageIndex: 4,
        message: "正在执行受限招股书成稿降级。",
        activity: "report_synthesis",
        monitorMeta: {
          method: "bounded_odr_fallback",
          inputChars: prompt.length,
          maxTokens: activeLimits.maxTokens,
          fallbackUsed: true
        },
        now
      });
      const generated = await openDeepResearchClient.runResearch({
        prompt,
        config: BOUNDED_ODR_CONFIG,
        signal: context.signal,
        checkpoint: context.checkpoint,
        resume: input.resume,
        onHeartbeat: progress.heartbeat
      });
      const completed = await completeReport({
        report: stripMarkdownFence(generated?.report),
        sources: Array.isArray(generated?.sources) ? generated.sources : [],
        threadId: generated?.threadId || "",
        assistantId: generated?.assistantId || "",
        method: "bounded_odr_fallback",
        metadata,
        prompt,
        startedAtMs,
        now,
        context,
        audit
      });
      return completed;
    } catch (error) {
      if (context.signal?.aborted) throw error;
      await audit.record("industry.prospectus.report_synthesis.failed", {
        companyName: metadata.companyName || "",
        method: "bounded_odr_fallback",
        elapsedSeconds: elapsedSeconds(startedAtMs, now()),
        reason: error.message || String(error)
      });
      return Result.fail(error);
    }
  }

  async function generateAnalysisModules(input = {}, context = {}) {
    const modules = Array.isArray(input.modules) ? input.modules : [];
    if (!modules.length) return Result.fail("招股书深度分析模块不能为空");
    if (!structuredJsonModelService?.generateJson && !textModelService?.isEnabled?.()) {
      return Result.fail("分主题深度分析模型不可用，禁止降级为简版报告");
    }
    const limits = { ...PROSPECTUS_MODULE_LIMITS, ...(input.limits || {}) };
    const completed = [];
    for (let index = 0; index < modules.length; index += limits.concurrency) {
      const batch = modules.slice(index, index + limits.concurrency);
      const results = await Promise.all(batch.map((module) => generateAnalysisModule(module, input.metadata, limits, context)));
      const failed = results.find((result) => !result.ok);
      if (failed) return failed;
      completed.push(...results.map((result) => result.module));
    }
    const structuredModuleCount = completed.filter((module) => module.outputContract === PROSPECTUS_MODULE_OUTPUT_VERSION).length;
    return Result.ok({
      modules: completed,
      generation: {
        method: structuredModuleCount === completed.length ? "structured_sectional_module_analysis" : "sectional_module_analysis",
        moduleCount: completed.length,
        structuredModuleCount
      }
    });
  }

  return { isEnabled, generateAnalysisModules, generateReport };
}

async function generateProspectusAnalysisModule(
  { structuredJsonModelService, textModelService },
  module,
  metadata,
  limits,
  context
) {
  context.reportProgress?.({
    stage: "prospectus-analysis-module",
    stageIndex: 4,
    status: "running",
    message: `正在分析：${module.label}。`,
    detail: `${module.pageNumbers?.length || 0} 个证据页；最低 ${module.minChars || 0} 字符。`,
    monitor: { kind: "prospectus", activity: "analysis_module", moduleKey: module.key, pageCount: module.pageNumbers?.length || 0 }
  });
  const run = withRetry(async () => {
    if (structuredJsonModelService?.generateJson) {
      const generated = await structuredJsonModelService.generateJson({
        label: `招股书结构化深度模块-${module.label}`,
        operation: "prospectus_analysis_module_structured",
        usageType: "入库生成",
        timeoutMs: limits.timeoutMs,
        maxTokens: limits.maxTokens,
        temperature: 0.1,
        auditMeta: { companyName: metadata?.companyName || "", moduleKey: module.key, pageCount: module.pageNumbers?.length || 0 },
        messages: [
          {
            role: "system",
            content: "你是 IPO 分主题尽调分析师。只使用用户提供的材料，返回合法 JSON 对象；不得搜索、编造来源或输出契约外栏目。每个 markdown 字段只写该栏目正文，不得重复一级标题。"
          },
          {
            role: "user",
            content: `${module.prompt}\n\n结构化输出契约：\n${JSON.stringify(describeProspectusModuleOutput(module), null, 2)}`
          }
        ]
      }, context);
      if (!generated.ok) throw new Error(generated.error || `${module.label}生成失败`);
      const normalized = normalizeProspectusAnalysisModule(generated.value, module);
      if (!normalized.ok) throw new Error(normalized.error);
      return { ...normalized, model: generated.model || "" };
    }
    const generated = await textModelService.generateText({
      label: `招股书深度模块-${module.label}`,
      operation: "prospectus_analysis_module",
      usageType: "入库生成",
      timeoutMs: limits.timeoutMs,
      maxAttempts: 1,
      maxTokens: limits.maxTokens,
      temperature: 0.1,
      auditMeta: { companyName: metadata?.companyName || "", moduleKey: module.key, pageCount: module.pageNumbers?.length || 0 },
      messages: [
        { role: "system", content: "你是 IPO 分主题尽调分析师。只根据给定页码、研究档案和外部来源撰写负责模块；不得搜索、不得编造来源、不得输出其他模块。" },
        { role: "user", content: module.prompt }
      ]
    }, context);
    if (!generated.ok) throw new Error(generated.error || `${module.label}生成失败`);
    const report = stripMarkdownFence(generated.text);
    if (report.length < Number(module.minChars || 0)) throw new Error(`${module.label}输出过短：${report.length} 字符`);
    return { report, model: generated.model || "", outputContract: "legacy_markdown_module" };
  }, {
    maxAttempts: limits.maxAttempts,
    baseDelayMs: 0,
    backoff: "fixed",
    shouldRetry: (error) => isRetryableModelError(error, { aborted: context.signal?.aborted }),
    signal: context.signal || null
  });
  try {
    const generated = await run();
    context.reportProgress?.({
      stage: "prospectus-analysis-module",
      stageIndex: 4,
      status: "success",
      message: `分主题分析完成：${module.label}。`,
      detail: `${generated.report.length} 字符；${module.pageNumbers?.length || 0} 个证据页。`,
      monitor: { kind: "prospectus", activity: "analysis_module", moduleKey: module.key, pageCount: module.pageNumbers?.length || 0, reportChars: generated.report.length }
    });
    return Result.ok({
      module: {
        ...module,
        report: generated.report,
        model: generated.model,
        sections: generated.sections || [],
        evidencePageNumbers: generated.evidencePageNumbers || [],
        warnings: generated.warnings || [],
        outputContract: generated.version || generated.outputContract
      }
    });
  } catch (error) {
    return Result.fail(error);
  }
}

async function completeReport({
  report,
  sources = [],
  threadId = "",
  assistantId = "",
  model = "",
  method,
  metadata,
  prompt,
  startedAtMs,
  now = () => new Date().toISOString(),
  context,
  audit
}) {
  const text = String(report || "").trim();
  if (!text) return Result.fail("招股书解读模型未返回报告正文");
  const elapsed = elapsedSeconds(startedAtMs, now());
  const generation = {
    method,
    inputChars: prompt.length,
    reportChars: text.length,
    elapsedSeconds: elapsed,
    fallbackUsed: method === "bounded_odr_fallback"
  };
  reportSynthesisProgress(context, {
    status: "success",
    message: "IPO 基本面分析初稿完成。",
    detail: `${method === "single_text_model" ? "单次文本综合" : "受限 ODR 降级"}生成 ${text.length} 字符，耗时 ${elapsed} 秒。`,
    monitor: buildSynthesisMonitor({
      ...generation,
      generationStatus: "complete",
      threadId,
      sourceCount: sources.length
    })
  });
  await audit.record("industry.prospectus.report_synthesis.complete", {
    companyName: metadata.companyName || "",
    model,
    ...generation
  });
  return Result.ok({ report: text, sources, threadId, assistantId, model, generation });
}

function reportSynthesisProgress(context, event) {
  context.reportProgress?.({ stage: "prospectus-analysis", stageIndex: 4, ...event });
}

function buildSynthesisMonitor(values = {}) {
  return { kind: "prospectus", activity: "report_synthesis", ...values };
}

function stripMarkdownFence(value) {
  return String(value || "").trim().replace(/^```(?:markdown|md)?\s*\n?/i, "").replace(/\n?```\s*$/i, "").trim();
}

function timestampMs(value) {
  const parsed = Date.parse(String(value || ""));
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function elapsedSeconds(startedAtMs, value) {
  return Math.max(0, Math.round((timestampMs(value) - startedAtMs) / 1000));
}

module.exports = {
  BOUNDED_ODR_CONFIG,
  PROSPECTUS_MODULE_LIMITS,
  PROSPECTUS_SYNTHESIS_LIMITS,
  createProspectusReportGenerationService,
  stripMarkdownFence
};
