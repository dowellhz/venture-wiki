"use strict";

function classifyEntryPresentationCandidate(entry = {}) {
  if (entry.type !== "速递" || entry.status !== "已发布" || entry.renderMode !== "markdown") return null;
  const text = [entry.title, entry.summary, entry.researchPlan?.title, entry.researchPlan?.topic]
    .map((value) => String(value || ""))
    .join(" ");
  const industry = /(?:人工智能|\bAI\b|生成式AI|大模型)/i.test(text)
    ? "ai"
    : /(?:医疗|医药|生物医药|Healthcare|Biotech|Medtech)/i.test(text)
      ? "medical"
      : "";
  const period = /(?:月报|月度)/.test(text)
    ? "monthly"
    : /(?:周报|周度|速递)/.test(text)
      ? "weekly"
      : "";
  return industry && period ? { industry, period } : null;
}

function isEntryPresentationCandidate(entry = {}) {
  return Boolean(classifyEntryPresentationCandidate(entry));
}

module.exports = {
  classifyEntryPresentationCandidate,
  isEntryPresentationCandidate
};
