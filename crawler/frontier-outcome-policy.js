"use strict";

function evaluateFrontierOutcome(fetched = {}) {
  const content = String(fetched.text || fetched.rawMarkdown || "").trim();
  const quality = fetched.quality || fetched.pageQuality || {};
  const relevance = fetched.relevance || fetched.aiAudit?.relevance || {};
  const httpStatus = Number(fetched.httpStatus || fetched.statusCode) || 0;
  const rejected = ["reject", "rejected", "blocked"].includes(quality.verdict)
    || (relevance.relevant === false && Number(relevance.confidence || 0) >= 0.9);
  return { usable: Boolean(content) && !rejected && httpStatus < 400, rejected,
    reason: httpStatus >= 400 ? `HTTP ${httpStatus}` : rejected ? "page_quality_or_relevance_rejected" : content ? "" : fetched.error || "empty_page",
    httpStatus,
    contentChars: content.length };
}
module.exports = { evaluateFrontierOutcome };
