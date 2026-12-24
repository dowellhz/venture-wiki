"use strict";

const {
  QUALITY_DECISIONS,
  createIndustryReportQualityDecision
} = require("./industry-research-contract.js");
const { getIndustryResearchProfile } = require("./industry-research-profile-registry.js");

const POLICY_VERSION = "industry-report-quality-v1";
const NON_FINAL_ARTIFACT_PATTERNS = Object.freeze([
  { code: "research_guide", pattern: /(?:本文件|本文档).{0,40}(?:研究指引|写作指引)/u },
  { code: "not_final_report", pattern: /不是(?:最终|正式)报告(?:本身)?/u },
  { code: "prompt_artifact", pattern: /(?:必须严格遵守的硬性约束清单|撰写纪律检查清单|任务定位与交付物)/u }
]);

function createIndustryReportQualityService({
  minimumReportChars = 1200,
  minimumSectionChars = 60
} = {}) {
  function inspectReport(input = {}) {
    const report = String(input.report || "").trim();
    const profile = input.profile || getIndustryResearchProfile(input);
    const sections = extractSections(report);
    const missingHeadings = profile.headings.filter((heading) => !sections.has(normalizeHeading(heading)));
    const emptyHeadings = profile.headings.filter((heading) => {
      const content = sections.get(normalizeHeading(heading));
      if (content === undefined) return false;
      const minimum = heading === profile.appendixHeading ? 20 : minimumSectionChars;
      return meaningfulLength(content) < minimum;
    });
    const blockingFindings = [
      ...artifactTypeFindings(report),
      ...generationFindings(input.generation),
      ...structureFindings({ report, missingHeadings, emptyHeadings, minimumReportChars }),
      ...endingFindings(report)
    ];
    const warnings = buildWarnings({ report, profile, sections, input });
    return createIndustryReportQualityDecision({
      decision: blockingFindings.length ? QUALITY_DECISIONS.REPAIR : QUALITY_DECISIONS.PUBLISH,
      policyVersion: POLICY_VERSION,
      blockingFindings,
      warnings,
      repairPlan: blockingFindings.length ? buildRepairPlan(blockingFindings) : null,
      inspection: {
        reportChars: report.length,
        headingCount: sections.size,
        requiredHeadingCount: profile.headings.length,
        missingHeadings,
        emptyHeadings,
        artifactType: blockingFindings.some((finding) => finding.code.startsWith("artifact_"))
          ? "non_final"
          : "final_report"
      }
    });
  }

  return Object.freeze({ inspectReport });
}

function inspectFinalReportArtifact(report = "", generation = {}) {
  const text = String(report || "").trim();
  const blockingFindings = [
    ...artifactTypeFindings(text),
    ...generationFindings(generation),
    ...endingFindings(text)
  ];
  return {
    ok: blockingFindings.length === 0,
    blockingFindings,
    reason: blockingFindings[0]?.message || ""
  };
}

function artifactTypeFindings(report) {
  return NON_FINAL_ARTIFACT_PATTERNS.flatMap((rule) => rule.pattern.test(report) ? [{
    code: `artifact_${rule.code}`,
    severity: "high",
    message: "产物是研究指引、Prompt 或写作约束，不是最终行业报告",
    evidence: report.match(rule.pattern)?.[0] || "",
    repairInstruction: "复用现有快照和研究结果生成最终报告，不要发布研究指引"
  }] : []);
}

function generationFindings(generation = {}) {
  const finishReason = String(generation?.finishReason || generation?.finish_reason || "").toLowerCase();
  if (!["length", "max_tokens", "token_limit"].includes(finishReason)) return [];
  return [{
    code: "generation_length_truncated",
    severity: "high",
    message: `模型因 ${finishReason} 停止，报告可能严重截断`,
    evidence: finishReason,
    repairInstruction: "从最后一个完整章节 checkpoint 续写缺失部分"
  }];
}

function structureFindings({ report, missingHeadings, emptyHeadings, minimumReportChars }) {
  const findings = [];
  if (!report) {
    findings.push({
      code: "report_empty",
      severity: "high",
      message: "行业报告正文为空",
      repairInstruction: "保留现有中间产物并重试正文生成"
    });
    return findings;
  }
  if (report.length < minimumReportChars) findings.push({
    code: "report_too_short",
    severity: "high",
    message: `行业报告仅 ${report.length} 字符，低于完整报告最低要求`,
    evidence: String(report.length),
    repairInstruction: "只补写缺少证据或分析的章节，不重跑已完成研究"
  });
  if (missingHeadings.length) findings.push({
    code: "required_sections_missing",
    severity: "high",
    message: `缺少章节：${missingHeadings.join("、")}`,
    evidence: missingHeadings.join("、"),
    repairInstruction: "根据行业研究快照定点补写缺失章节"
  });
  if (emptyHeadings.length) findings.push({
    code: "required_sections_empty",
    severity: "high",
    message: `章节内容为空或仅有占位符：${emptyHeadings.join("、")}`,
    evidence: emptyHeadings.join("、"),
    repairInstruction: "为对应章节补充有来源的分析，禁止使用待补充占位符"
  });
  return findings;
}

function endingFindings(report) {
  if (!report) return [];
  const lastLine = report.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean).at(-1) || "";
  if (isCompleteLastLine(lastLine)) return [];
  return [{
    code: "report_incomplete_ending",
    severity: "high",
    message: "报告最后一行疑似在句子中间截断",
    evidence: lastLine.slice(-240),
    repairInstruction: "从最后一个完整段落续写，并重新检查末尾章节"
  }];
}

function buildWarnings({ report, profile, sections, input }) {
  const warnings = [];
  if (!/https?:\/\//iu.test(report)) warnings.push("报告没有外部来源 URL");
  const thesisSection = sections.get(normalizeHeading(profile.headings[0])) || "";
  if (profile.mode === "industry_research" && !/(反向|证伪|推翻|不支持)/u.test(report)) {
    warnings.push("行业判断缺少反向证据或证伪条件");
  }
  if (profile.mode === "industry_research" && meaningfulLength(thesisSection) < 160) {
    warnings.push("核心行业判断过短，可能没有呈现判断变化与投资含义");
  }
  if (input.hasHistoricalBaseline === false && /(增长|下降|升温|降温|加速|放缓)/u.test(report)) {
    warnings.push("缺少历史基线但使用了趋势变化措辞");
  }
  return warnings;
}

function buildRepairPlan(findings) {
  return {
    strategy: "targeted_rewrite",
    maxAttempts: 2,
    preserveExistingContent: true,
    stages: Array.from(new Set(findings.map((finding) => finding.code)))
  };
}

function extractSections(report = "") {
  const sections = new Map();
  const lines = String(report || "").replace(/\r/gu, "").split("\n");
  let current = "";
  let buffer = [];
  const flush = () => {
    if (current) sections.set(normalizeHeading(current), buffer.join("\n").trim());
  };
  for (const line of lines) {
    const match = line.match(/^#\s+(.+?)\s*$/u);
    if (!match) {
      if (current) buffer.push(line);
      continue;
    }
    flush();
    current = match[1];
    buffer = [];
  }
  flush();
  return sections;
}

function isCompleteLastLine(line = "") {
  const text = String(line || "").trim();
  if (!text) return false;
  if (text.length < 40) return true;
  if (/^(?:---|```|\|)$/u.test(text)) return true;
  if (/^(?:(?:[-*]|\d+[.)]|\[\d+\])\s+).+?(?::\s*)?https?:\/\/\S+$/iu.test(text)) return true;
  if (/[。！？.!?；;：:）)\]】]$/u.test(text)) return true;
  if (/\]\((?:https?:\/\/|wiki:\/\/)[^)]+\)$/iu.test(text)) return true;
  if (/^(?:[-*]\s+)?https?:\/\/\S+$/iu.test(text)) return true;
  return false;
}

function meaningfulLength(value = "") {
  return String(value || "")
    .replace(/https?:\/\/\S+/giu, "")
    .replace(/[#>*_`|\-\s]/gu, "")
    .length;
}

function normalizeHeading(value = "") {
  return String(value || "").normalize("NFKC").replace(/\s+/gu, "").toLocaleLowerCase();
}

module.exports = {
  POLICY_VERSION,
  createIndustryReportQualityService,
  extractSections,
  inspectFinalReportArtifact,
  isCompleteLastLine
};
