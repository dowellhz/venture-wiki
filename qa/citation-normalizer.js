"use strict";

const {
  isExternalEvidenceContext
} = require("./citation-provenance-policy.js");

function normalizeCitations(citations, contexts = [], options = {}) {
  const sourceContexts = Array.isArray(contexts) ? contexts : [];
  const provided = Array.isArray(citations) ? citations : [];
  const fallbackToContexts = options.fallbackToContexts !== false;
  const requested = provided.length
    ? provided.slice(0, 5)
    : (fallbackToContexts ? sourceContexts.slice(0, 3).map((_item, index) => ({ id: `C${index + 1}` })) : []);
  const seen = new Set();
  const output = [];

  for (const item of requested) {
    const resolved = resolveCitationContext(item, sourceContexts);
    if (!resolved) continue;
    const { context, contextIndex } = resolved;
    if (options.externalOnly && !isExternalEvidenceContext(context)) continue;
    const citation = citationFromContext(context, contextIndex);
    const key = citationIdentityKey(citation);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    output.push(citation);
  }
  return output;
}

function resolveCitationContext(citation = {}, contexts = []) {
  const id = String(citation?.id || "").trim();
  const positional = /^C(\d+)$/i.exec(id);
  if (positional) {
    const contextIndex = Number(positional[1]) - 1;
    const context = contexts[contextIndex];
    return context ? { context, contextIndex } : null;
  }
  const contextIndex = contexts.findIndex((context) => String(context?.id || "") === id);
  return contextIndex >= 0 ? { context: contexts[contextIndex], contextIndex } : null;
}

function citationFromContext(context = {}, contextIndex = 0) {
  return {
    id: `C${contextIndex + 1}`,
    title: context.entryTitle || context.title || "",
    sourceId: context.sourceId || "",
    sourceTitle: context.sourceTitle || "",
    url: context.url || context.sourceUrl || context.href || "",
    markdownPath: context.markdownPath || "",
    sourceType: context.sourceType || "",
    externalEvidence: isExternalEvidenceContext(context)
  };
}

function citationIdentityKey(citation = {}) {
  const url = String(citation.url || "").trim().toLowerCase().replace(/#.*$/, "");
  if (url) return `url:${url}`;
  const sourceId = String(citation.sourceId || "").trim();
  if (sourceId) return `source:${sourceId}`;
  return "";
}

module.exports = {
  citationFromContext,
  normalizeCitations,
  resolveCitationContext
};
