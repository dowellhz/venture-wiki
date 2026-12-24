"use strict";

const AI_HYPOTHESIS_HEADING = "AI 推演与待验证假设";
const RELAXED_HYPOTHESIS_CATEGORIES = new Set(["technical_attribution", "other"]);

function inspectProspectusAiHypothesisAppendix(markdown = "") {
  const text = String(markdown || "");
  const sections = locateHypothesisSections(text);
  if (!sections.length) return { ok: true, present: false, hypothesisCount: 0 };
  if (sections.length > 1) return failure("AI 推演附录只能出现一次");
  const section = sections[0];
  if (!/^(?:参考来源|待核验参考)$/u.test(section.nextHeading)) return failure("AI 推演附录必须紧邻参考来源之前");
  const blocks = section.body.split(/^##\s+/mu).slice(1).map((block) => block.trim()).filter(Boolean);
  if (!blocks.length) return failure("AI 推演附录没有结构化假设");
  for (const block of blocks) {
    const normalized = block.replace(/[\*_`『』「」]/gu, "");
    if (!/^假设\s+(?:H?\d+|[一二三四五六七八九十]+)\s*[：:]/u.test(normalized)) return failure("AI 推演条目标题必须使用“假设 H1：…”格式");
    if (!/AI\s*猜测（非事实）\s*[：:]/iu.test(normalized)) return failure("AI 推演条目缺少“AI 猜测（非事实）”标签");
    if (!/推演依据\s*[：:]/u.test(normalized)) return failure("AI 推演条目缺少推演依据");
    if (!/置信度\s*[：:]\s*(?:低|中低|中等|中)(?:\s|$|[。；;])/u.test(normalized)) return failure("AI 推演置信度只能为低、中低或中");
    if (!/验证方式\s*[：:]/u.test(normalized)) return failure("AI 推演条目缺少验证方式");
  }
  return { ok: true, present: true, hypothesisCount: blocks.length, ...section };
}

function sanitizeProspectusAiHypothesisAppendix(markdown = "") {
  const text = String(markdown || "");
  const inspection = inspectProspectusAiHypothesisAppendix(text);
  if (inspection.ok) return { report: text, removed: false, reason: "" };
  const sections = locateHypothesisSections(text);
  const report = sections
    .slice()
    .sort((left, right) => right.headingStart - left.headingStart)
    .reduce((value, section) => `${value.slice(0, section.headingStart)}${value.slice(section.bodyEnd)}`, text)
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
  return { report, removed: sections.length > 0, reason: inspection.reason || "AI 推演附录格式不合格" };
}

function applyProspectusAiHypothesisAuditPolicy(audit = {}, markdown = "") {
  const appendix = inspectProspectusAiHypothesisAppendix(markdown);
  if (!appendix.ok || !appendix.present) return audit;
  const findings = (audit.findings || []).map((finding) => {
    if (!["critical", "high"].includes(finding?.severity)) return finding;
    if (!RELAXED_HYPOTHESIS_CATEGORIES.has(finding?.category)) return finding;
    if (!isFindingInsideHypothesisAppendix(finding, markdown, appendix)) return finding;
    return {
      ...finding,
      originalSeverity: finding.severity,
      severity: "medium",
      disposition: "ai_hypothesis_warning",
      problem: `AI 推演附录提示：${String(finding.problem || finding.reportClaim || finding.code || "假设证据不足")}`
    };
  });
  const blockingFindings = findings.filter((finding) => ["critical", "high"].includes(finding?.severity));
  return {
    ...audit,
    ok: blockingFindings.length === 0,
    findings,
    blockingFindings,
    hypothesisWarningCount: findings.filter((finding) => finding?.disposition === "ai_hypothesis_warning").length
  };
}

function isFindingInsideHypothesisAppendix(finding = {}, markdown = "", appendix = null) {
  const match = String(finding.reportMatch || "").trim();
  if (match.length < 8 || String(markdown || "").split(match).length !== 2) return false;
  const section = appendix?.present ? appendix : inspectProspectusAiHypothesisAppendix(markdown);
  if (!section.ok || !section.present) return false;
  const index = String(markdown || "").indexOf(match);
  return index >= section.bodyStart && index < section.bodyEnd;
}

function locateHypothesisSections(text) {
  const pattern = new RegExp(`(^|\\n)#\\s*${AI_HYPOTHESIS_HEADING}[^\\S\\r\\n]*(?:\\n|$)`, "gu");
  return Array.from(text.matchAll(pattern)).map((match) => {
    const bodyStart = match.index + match[0].length;
    const nextMatch = /\n#\s+(.+?)\s*(?:\n|$)/u.exec(text.slice(bodyStart));
    const bodyEnd = nextMatch ? bodyStart + nextMatch.index : text.length;
    return { headingStart: match.index, bodyStart, bodyEnd, body: text.slice(bodyStart, bodyEnd), nextHeading: nextMatch?.[1] || "" };
  });
}

function failure(reason) {
  return { ok: false, present: true, reason, hypothesisCount: 0 };
}

module.exports = {
  AI_HYPOTHESIS_HEADING,
  RELAXED_HYPOTHESIS_CATEGORIES,
  applyProspectusAiHypothesisAuditPolicy,
  inspectProspectusAiHypothesisAppendix,
  isFindingInsideHypothesisAppendix,
  sanitizeProspectusAiHypothesisAppendix
};
