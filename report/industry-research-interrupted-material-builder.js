"use strict";

const { buildFallbackIndustryResearchPlan } = require("./industry-research-plan-schema.js");

function buildInterruptedIndustryResearchMaterial({
  title,
  template,
  researchRequirements = "",
  error,
  pipelineState = {},
  checkpoint = null,
  now = () => new Date().toISOString()
} = {}) {
  const reason = safeErrorMessage(error);
  const planningResult = pipelineState.planningResult || {};
  const planning = planningResult.plan || buildFallbackIndustryResearchPlan({
    title,
    template: template.key,
    requirements: researchRequirements,
    reason,
    generatedAt: now()
  });
  const seedPages = Array.isArray(pipelineState.seedPages) ? pipelineState.seedPages : [];
  const openDeepResearch = checkpoint && typeof checkpoint === "object" ? checkpoint : null;
  const threadId = openDeepResearch?.threadId || "";
  const retryable = error?.code !== "OPEN_DEEP_RESEARCH_RECOVERY_EXHAUSTED"
    && error?.retryable !== false;
  const report = buildInterruptedReport({ title, template, planning, seedPages, reason });
  return {
    title: `${title} ${template.label} Deep Research（待恢复）.md`,
    text: report,
    path: `open-deep-research://industry/${template.key}/${encodeURIComponent(title)}`,
    originalPath: threadId ? `open-deep-research-thread://${threadId}` : "",
    version: `open-deep-research-interrupted:${now()}`,
    syncedAt: now(),
    sourceType: "Open Deep Research",
    channel: "行业 Deep Research",
    entryName: title,
    entryType: "行业",
    researchTemplate: template.key,
    renderMode: "markdown",
    publicPages: seedPages,
    figures: [],
    assets: [],
    autoPublishEligible: false,
    requiresHumanReview: true,
    researchPlan: {
      engine: "open_deep_research",
      template: template.key,
      templateLabel: template.label,
      renderMode: "markdown",
      threadId,
      assistantId: openDeepResearch?.assistantId || "",
      sections: template.sections,
      planning,
      planningMode: planning.status,
      planningModel: planningResult.model || planning.model || "",
      planningDurationMs: planningResult.durationMs || planning.durationMs || 0,
      researchRequirements,
      openDeepResearch,
      sourceCount: seedPages.length,
      seedSourceCount: seedPages.length,
      autoPublishEligible: false,
      blockingReasons: [`研究生成在 ${error?.pipelineStep || "generate"} 阶段中断：${reason}`],
      warnings: ["已保留研究计划、种子来源和远端 run，可由后台自动复审继续。"],
      generation: {
        status: "interrupted",
        step: error?.pipelineStep || "generate",
        retryable,
        error: reason,
        interruptedAt: now()
      },
      repair: {
        attempted: true,
        ok: false,
        error: reason,
        threadId,
        retryable,
        qualityPassed: null,
        remainingQualityReason: "等待恢复原研究任务"
      },
      reaudit: {
        attempts: 0,
        maxAttempts: 2,
        status: "retryable",
        retryable,
        error: reason
      }
    },
    sourcePriority: "deep-research"
  };
}

function buildInterruptedReport({ title, template, planning, seedPages, reason }) {
  const sections = (planning.sections || template.sections || [])
    .map((section) => `- ${typeof section === "string" ? section : section.title || section.name || ""}`)
    .filter((line) => line !== "- ");
  const questions = (planning.questions || [])
    .map((question) => `- ${typeof question === "string" ? question : question.question || question.title || ""}`)
    .filter((line) => line !== "- ");
  const sources = seedPages
    .filter((page) => page?.url)
    .map((page) => `- [${page.title || page.url}](${page.url})`);
  return [
    `# ${title} ${template.label}`,
    "",
    "> 研究生成暂时中断。系统已保留下面的研究计划、来源和运行 checkpoint，后台将自动继续；本草稿不是最终研究结论。",
    "",
    "## 当前状态",
    "",
    `- 中断原因：${reason}`,
    "- 发布状态：未发布，等待自动恢复",
    "",
    "## 已确定的研究框架",
    "",
    ...(sections.length ? sections : ["- 研究框架已创建，等待恢复后展开。"]),
    "",
    "## 待回答的核心问题",
    "",
    ...(questions.length ? questions : ["- 按研究模板继续检索、交叉验证并形成结论。"]),
    "",
    "## 已获取的种子来源",
    "",
    ...(sources.length ? sources : ["- 暂无已验证种子来源；恢复后由研究服务继续检索。"])
  ].join("\n");
}

function safeErrorMessage(error) {
  return String(error?.message || error || "研究服务暂时不可用")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 500);
}

module.exports = { buildInterruptedIndustryResearchMaterial };
