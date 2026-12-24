"use strict";

const {
  buildFinding,
  clean
} = require("./company-quality-utils.js");

const GARBLED_RE = /�{2,}|(?:[\u00c0-\u00ff]{8,})/;

function inspectEvidenceHealth(entry, findings) {
  const evidence = Array.isArray(entry.fieldEvidence) ? entry.fieldEvidence : [];
  const bad = [];
  for (const item of evidence) {
    for (const source of item.sources || []) {
      const quote = clean(source.quote);
      if (quote && GARBLED_RE.test(quote)) {
        bad.push(item.fieldLabel || item.fieldKey || "未命名字段");
        break;
      }
    }
  }
  if (!bad.length) return;
  const labels = Array.from(new Set(bad)).slice(0, 6).join("、");
  findings.push(buildFinding(
    "warn",
    "evidence_quote_garbled",
    "字段证据 quote 出现乱码",
    `以下字段的证据摘录不可读，不能作为强证据：${labels}。`
  ));
}

function cleanGarbledFieldEvidence(fieldEvidence = []) {
  if (!Array.isArray(fieldEvidence) || !fieldEvidence.length) return { changed: false, items: fieldEvidence || [] };
  let changed = false;
  const items = fieldEvidence.map((item) => {
    const sources = Array.isArray(item?.sources) ? item.sources : [];
    const nextSources = sources.filter((source) => !GARBLED_RE.test(clean(source?.quote)));
    if (nextSources.length === sources.length) return item;
    changed = true;
    const next = { ...(item || {}), sources: nextSources };
    if (!nextSources.length && ["verified", "single", "conflict"].includes(String(next.status || ""))) {
      next.status = "weak";
      next.confidence = Math.min(Number(next.confidence || 0.15), 0.15);
      next.reasons = ["证据摘录乱码，已移除来源"];
    }
    return next;
  });
  return { changed, items };
}

module.exports = {
  cleanGarbledFieldEvidence,
  inspectEvidenceHealth
};
