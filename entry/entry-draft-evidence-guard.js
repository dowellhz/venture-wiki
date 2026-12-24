"use strict";

const { createWikiRepository } = require("../repositories/wiki-repository.js");

function draftHasNoEvidence(draft, state, minParsedTextLength = 20) {
  const sources = createWikiRepository(state).findSourcesByIds(draft.sourceIds || []);
  if (!sources.length) return true;
  return sources.every((source) => {
    const parsedText = String(source.parsedText || "").trim();
    const summary = String(source.summary || "").trim();
    const publicPages = Array.isArray(source.publicPages) ? source.publicPages : [];
    const hasRawPage = publicPages.some((page) => String(page.rawText || "").trim().length >= minParsedTextLength);
    const hasParsedText = parsedText.length >= minParsedTextLength && !parsedText.includes("未解析到正文") && !parsedText.includes("未获得可用内容");
    const hasUsefulSummary = summary.length >= minParsedTextLength && !summary.includes("正文解析服务接入后") && !summary.includes("暂无可用信息");
    if (source.requireSourceVerification && !hasRawPage && !hasParsedText && !hasUsefulSummary) return true;
    return !hasRawPage && !hasParsedText && !hasUsefulSummary;
  });
}

module.exports = {
  draftHasNoEvidence
};
