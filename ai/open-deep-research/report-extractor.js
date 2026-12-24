"use strict";

function extractFinalReport(value) {
  const directCandidates = collectStringCandidatesByPreferredKey(value, [
    "final_report",
    "finalReport",
    "report",
    "markdown",
    "answer"
  ]);
  const candidates = directCandidates.filter((candidate) => looksLikeReport(candidate.text));
  const messages = collectMessages(value);
  const outputMessages = messages.filter((message) => isOutputMessageRole(message?.role || message?.type));
  for (let index = outputMessages.length - 1; index >= 0; index -= 1) {
    const content = messageContentToString(outputMessages[index]?.content);
    if (looksLikeReport(content)) candidates.push({ key: "assistant_message", text: content, priority: 70 });
  }
  const rolelessMessages = messages.filter((message) => !message?.role && !message?.type);
  for (let index = rolelessMessages.length - 1; index >= 0; index -= 1) {
    const content = messageContentToString(rolelessMessages[index]?.content);
    if (looksLikeReport(content)) candidates.push({ key: "message", text: content, priority: 55 });
  }
  const nonUserMessages = messages.filter((message) => !isInputMessageRole(message?.role || message?.type));
  for (let index = nonUserMessages.length - 1; index >= 0; index -= 1) {
    const content = messageContentToString(nonUserMessages[index]?.content);
    if (looksLikeReport(content)) candidates.push({ key: "non_user_message", text: content, priority: 45 });
  }
  const best = selectBestReportCandidate(candidates);
  if (best) return best.text.trim();
  const fallback = selectBestReportCandidate(directCandidates);
  return fallback && !looksLikeFailureReport(fallback.text) ? fallback.text.trim() : "";
}

function extractReportCompletion(value, report = "") {
  const expected = String(report || "").trim();
  const messages = collectMessages(value).filter((message) => {
    const metadata = message?.response_metadata || message?.responseMetadata;
    return metadata && typeof metadata === "object";
  });
  const matching = messages.filter((message) => (
    expected && messageContentToString(message?.content).trim() === expected
  ));
  const message = matching.at(-1) || messages.at(-1) || {};
  const metadata = message.response_metadata || message.responseMetadata || {};
  const tokenUsage = metadata.token_usage || metadata.tokenUsage || {};
  const usage = message.usage_metadata || message.usageMetadata || {};
  const finishReason = String(metadata.finish_reason || metadata.finishReason || "").trim().toLowerCase();
  return {
    finishReason,
    inputTokens: nonNegativeNumber(tokenUsage.prompt_tokens ?? usage.input_tokens),
    outputTokens: nonNegativeNumber(tokenUsage.completion_tokens ?? usage.output_tokens),
    truncated: isTruncatedFinishReason(finishReason)
  };
}

function isTruncatedFinishReason(value) {
  return ["length", "max_tokens", "max_output_tokens"].includes(String(value || "").trim().toLowerCase());
}

function nonNegativeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function isOutputMessageRole(role) {
  return /^(assistant|ai|tool|system)$/i.test(String(role || ""));
}

function isInputMessageRole(role) {
  return /^(user|human)$/i.test(String(role || ""));
}

function collectStringCandidatesByPreferredKey(value, keys) {
  const seen = new Set();
  const queue = [value];
  const keyPriority = new Map(keys.map((key, index) => [key, Math.max(1, keys.length - index) * 20]));
  const candidates = [];
  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    for (const key of keys) {
      if (typeof current[key] === "string" && current[key].trim()) {
        candidates.push({
          key,
          text: current[key],
          priority: keyPriority.get(key) || 0
        });
      }
    }
    for (const item of Object.values(current)) {
      if (item && typeof item === "object") queue.push(item);
    }
  }
  return candidates;
}

function selectBestReportCandidate(candidates = []) {
  let best = null;
  let bestScore = -Infinity;
  const seen = new Set();
  for (const candidate of candidates) {
    const text = String(candidate?.text || "").trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    const score = reportCandidateScore(text, candidate?.priority || 0);
    if (score > bestScore) {
      best = { ...candidate, text };
      bestScore = score;
    }
  }
  return best;
}

function reportCandidateScore(text, priority = 0) {
  const value = String(text || "").trim();
  const lengthScore = Math.min(value.length, 30000) / 100;
  const hasReferenceHeading = /^#{1,6}\s*(?:参考来源|引用来源|资料来源)\s*$/m.test(value);
  const hasSummaryHeading = /^#{1,6}\s*摘要\s*$/m.test(value);
  const headingCount = (value.match(/^#{1,6}\s+/gm) || []).length;
  const abruptPenalty = looksAbruptlyTruncated(value) ? 300 : 0;
  return Number(priority || 0)
    + lengthScore
    + (hasReferenceHeading ? 500 : 0)
    + (hasSummaryHeading ? 100 : 0)
    + Math.min(headingCount, 12) * 12
    - abruptPenalty;
}

function looksAbruptlyTruncated(value) {
  const text = String(value || "").trim();
  if (!text) return false;
  if (/[。！？.!?)）\]】”"']$/.test(text)) return false;
  if (/^#{1,6}\s*(?:参考来源|引用来源|资料来源)\s*$/m.test(text)) return false;
  const tail = text.slice(-120).trim();
  return /(?:^|\n)\s*(?:\d+[.)、]|[-*+])\s*(?:对|将|在|为|与|及|和|的|[^\s]{0,8})$/u.test(tail)
    || /[，、：；（(]$/u.test(tail);
}

function collectMessages(value) {
  const messages = [];
  const seen = new Set();
  const queue = [value];
  while (queue.length) {
    const current = queue.shift();
    if (!current || typeof current !== "object" || seen.has(current)) continue;
    seen.add(current);
    if (Array.isArray(current.messages)) messages.push(...current.messages.filter(Boolean));
    if (Array.isArray(current.values?.messages)) messages.push(...current.values.messages.filter(Boolean));
    for (const item of Object.values(current)) {
      if (Array.isArray(item)) queue.push(...item.filter((child) => child && typeof child === "object"));
      else if (item && typeof item === "object") queue.push(item);
    }
  }
  return messages;
}

function messageContentToString(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((item) => {
      if (typeof item === "string") return item;
      return item?.text || item?.content || "";
    }).filter(Boolean).join("\n");
  }
  return "";
}

function looksLikeReport(value) {
  const text = String(value || "").trim();
  if (looksLikeFailureReport(text)) return false;
  if (text.length < 80) return false;
  if (/^#{1,3}\s+/m.test(text) && text.length >= 80) return true;
  if (text.length < 200) return false;
  return /(^|\n)#{1,3}\s|行业|参考来源|市场|风险|趋势/.test(text);
}

function looksLikeFailureReport(value) {
  const text = String(value || "").trim();
  return /^(?:error generating final report|report generation failed|final report generation exceeded)\b/i.test(text);
}

module.exports = {
  extractFinalReport,
  extractReportCompletion,
  looksLikeFailureReport
};
