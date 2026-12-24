"use strict";

const HIGH_RISK_TITLE_RE = /(CEO|首席执行官)/i;
const LEADERSHIP_RE = /(创始|带队|负责人|核心成员|核心团队|法定代表人|董事长|总经理|CEO|首席执行官)/i;
const PROGRESS_RE = /(融资|投资|入驻|交付|部署|客户|研发|发布|完成|成立|估值|产品|应用|规模化)/i;
const FACT_RE = /[\u4e00-\u9fa5A-Za-z0-9]{2,}/;
const PLACEHOLDER_RE = /(待补充|待核验|未披露|暂无|不详|unknown|n\/a|无法确认|未找到相关可确认信息|需补充材料|人工核验)/i;

function comparePatchQuality(patch = null, plan = {}, researchBundle = {}, entry = {}) {
  if (!patch?.operations?.length) return emptyComparison(["no-operations"]);
  const sourceText = collectSourceText(researchBundle);
  const results = patch.operations.map((operation) => compareOperation(operation, plan, sourceText, entry));
  const score = clampAverage(results.map((item) => item.score));
  const risks = unique(results.flatMap((item) => item.risks));
  const reasons = unique(results.flatMap((item) => item.reasons));
  const improved = results.every((item) => item.improved) && !risks.some((risk) => risk.startsWith("high:"));
  return {
    improved,
    score,
    decision: score >= 0.85 && improved ? "auto_apply_candidate" : score >= 0.65 && improved ? "review_required" : "reject",
    reasons,
    risks,
    operations: results
  };
}

function compareOperation(operation = {}, plan = {}, sourceText = "", entry = {}) {
  const rawBefore = cleanText(operation.before || readEntryPath(entry, operation.path));
  const before = isPlaceholderContent(rawBefore) ? "" : rawBefore;
  const after = cleanText(operation.after);
  const reasons = [];
  const risks = [];
  let score = 0;
  if (isPlaceholderContent(after)) {
    return {
      path: operation.path || "",
      improved: false,
      score: 0,
      reasons: ["placeholder-content"],
      risks: ["high:placeholder-content"]
    };
  }
  if (after && after.length > before.length + 8) {
    score += 0.28;
    reasons.push("new-content-adds-information");
  }
  if (!before && after) {
    score += 0.18;
    reasons.push("fills-empty-field");
  }
  if (operation.sourceRefs?.length) {
    score += 0.18;
    reasons.push("has-source-refs");
  }
  if (isSupportedBySource(after, sourceText)) {
    score += 0.22;
    reasons.push("content-supported-by-source-text");
  } else {
    risks.push("medium:source-text-support-weak");
  }
  if (matchesFindingTarget(operation.path, plan.category)) {
    score += 0.14;
    reasons.push("matches-lint-target");
  }
  if (operation.path === "sections.CEO" && !HIGH_RISK_TITLE_RE.test(after)) risks.push("high:ceo-title-not-supported");
  if (operation.path === "sections.创始团队" && !LEADERSHIP_RE.test(after)) risks.push("medium:leadership-signal-missing");
  if (operation.path === "sections.经营进展" && !PROGRESS_RE.test(after)) risks.push("medium:progress-signal-missing");
  if (!FACT_RE.test(after)) risks.push("high:content-too-thin");
  return {
    path: operation.path || "",
    improved: score >= 0.65 && !risks.some((risk) => risk.startsWith("high:")),
    score: clamp(score),
    reasons,
    risks
  };
}

function matchesFindingTarget(path = "", category = "") {
  if (category === "thin_ceo_profile") return path === "sections.CEO" || path === "sections.创始团队";
  if (category === "thin_company_intro") return path === "summary" || path.startsWith("sections.");
  if (category === "company_field_gap") return path.startsWith("sections.");
  if (category === "stale_claim") return path === "summary" || path === "sections.经营进展";
  return true;
}

function isSupportedBySource(text = "", sourceText = "") {
  const normalizedSource = compact(sourceText);
  if (!normalizedSource) return false;
  const normalizedText = compact(text);
  if (normalizedText && normalizedSource.includes(normalizedText)) return true;
  const tokens = extractEvidenceTokens(text);
  if (!tokens.length) return false;
  const matched = tokens.filter((token) => normalizedSource.includes(compact(token))).length;
  return matched >= Math.min(3, tokens.length);
}

function extractEvidenceTokens(text = "") {
  const value = String(text || "");
  const tokens = [];
  for (const match of compact(value).matchAll(/\d{4}年\d{1,2}月(?:\d{1,2}日)?/g)) tokens.push(match[0]);
  for (const match of compact(value).matchAll(/\d{4}-\d{1,2}(?:-\d{1,2})?/g)) tokens.push(match[0]);
  for (const match of value.matchAll(/[A-Za-z][A-Za-z0-9.-]{1,}/g)) tokens.push(match[0]);
  for (const match of value.matchAll(/[\u4e00-\u9fa5]{2,}/g)) {
    const chunk = match[0];
    if (chunk.length <= 6) tokens.push(chunk);
    for (let index = 0; index < chunk.length - 1; index += 1) tokens.push(chunk.slice(index, index + 2));
  }
  return unique(tokens)
    .filter((token) => !/^(公司|创始|团队|业务|负责|加入|完成|来源|信息|随后|曾任)$/.test(token))
    .slice(0, 16);
}

function collectSourceText(bundle = {}) {
  return (bundle.sources || []).map((source) => [source.title, source.text].filter(Boolean).join(" ")).join("\n");
}

function readEntryPath(entry = {}, path = "") {
  if (path === "summary") return entry.summary || "";
  if (path.startsWith("sections.")) return entry.sections?.[path.slice("sections.".length)] || "";
  return "";
}

function emptyComparison(risks = []) {
  return { improved: false, score: 0, decision: "reject", reasons: [], risks, operations: [] };
}

function cleanText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function compact(value = "") {
  return cleanText(value).replace(/\s+/g, "");
}

function isPlaceholderContent(value = "") {
  return PLACEHOLDER_RE.test(cleanText(value));
}

function clampAverage(values = []) {
  if (!values.length) return 0;
  return clamp(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function clamp(value) {
  return Math.max(0, Math.min(1, Number(value) || 0));
}

function unique(items = []) {
  return Array.from(new Set(items.filter(Boolean)));
}

module.exports = {
  comparePatchQuality,
  isSupportedBySource,
  extractEvidenceTokens,
  isPlaceholderContent,
  matchesFindingTarget
};
