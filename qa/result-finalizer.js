const {
  PROVENANCE_STATUS,
  isExternalEvidenceContext,
  normalizeProvenanceStatus,
  requiresExternalEvidence
} = require("./citation-provenance-policy.js");

function finalizeRetrievalTrace(trace, contexts = [], answerAudit = null) {
  if (!trace) return null;
  return {
    ...trace,
    contexts: contexts.slice(0, 12).map((item, index) => ({
      id: item.id || "",
      rank: index + 1,
      method: item.retrievalMethod || inferContextMethod(item),
      sourceType: item.sourceType || inferContextSourceType(item),
      entryTitle: item.entryTitle || "",
      sourceId: item.sourceId || "",
      sourceTitle: item.sourceTitle || "",
      url: item.url || item.sourceUrl || item.href || "",
      markdownPath: item.markdownPath || "",
      externalEvidence: isExternalEvidenceContext(item),
      score: Number(item.score || 0),
      preview: String(item.text || "").replace(/\s+/g, " ").slice(0, 160)
    })),
    answerAudit
  };
}

function buildQaAnswerAudit({ question, answer, contexts = [], citations = [], strategy, provenanceStatus = "" }) {
  const expected = strategy.expectedEvidence || [];
  const evidenceText = contexts.map((item) => item.text || "").join("\n");
  const text = [answer, evidenceText].join("\n");
  const provenanceRequired = requiresExternalEvidence(strategy);
  const normalizedProvenanceStatus = provenanceRequired
    ? normalizeProvenanceStatus(provenanceStatus)
    : "";
  const hasVerifiedExternalCitation = citations.some((citation) => citation.externalEvidence === true);
  const provenanceSupported = !provenanceRequired || (
    normalizedProvenanceStatus === PROVENANCE_STATUS.SUPPORTED
    && hasVerifiedExternalCitation
  );
  const covered = provenanceSupported
    ? expected.filter((item) => evidenceSlotCovered(item, evidenceText, question))
    : [];
  const coverage = expected.length ? covered.length / expected.length : 1;
  const warnings = [];
  if (provenanceRequired && !provenanceSupported) warnings.push("缺少可核验外部来源");
  else if (!citations.length) warnings.push("缺少引用来源");
  if (coverage < strategy.minCoverage) warnings.push("证据覆盖不足");
  if (/名义股东|代名人|nominee/i.test(text) && !/真实|背后|实际|最終|最终/i.test(String(answer || ""))) warnings.push("可能未区分名义股东和真实投资人");
  if (/客户|客戶/.test(question) && /供应商|供應商/.test(String(answer || "")) && !/客户|客戶/.test(String(answer || ""))) warnings.push("可能混淆客户与供应商");
  return {
    expectedEvidence: expected,
    coveredEvidence: covered,
    missingEvidence: expected.filter((item) => !covered.includes(item)),
    coverage: Number(coverage.toFixed(2)),
    warnings,
    status: warnings.length ? "需要复核" : "通过",
    ...(provenanceRequired ? { provenanceStatus: normalizedProvenanceStatus } : {})
  };
}

function evidenceSlotCovered(slot, text, question) {
  const value = String(text || "");
  if (/姓名|名称|投资方|股东|客户|供应商/.test(slot)) return /[一-龥A-Za-z0-9]{2,}(?:公司|集团|资本|基金|先生|女士|客户|商家|卖家|品牌|平台|有限合伙|LLC|Capital|Ventures|Fund)?/.test(value);
  if (/持股|股份|比例/.test(slot)) return /\d+(?:\.\d+)?\s*%|持股|股份|股权|股權/.test(value);
  if (/时间|期间|轮次/.test(slot)) return /\d{4}年|\d{1,2}月|A轮|B轮|C轮|D轮|Pre-A|天使轮|IPO|上市/i.test(value);
  if (/财务|指标/.test(slot)) return /收入|营收|利润|毛利|现金流|订单|GMV|ARR|\d+(?:\.\d+)?\s*(?:万|亿|元|%)/i.test(value);
  if (/业务|产品|风险|问题|市场|竞争|关系|证据|说明/.test(slot)) return value.replace(/\s+/g, "").length > 30;
  return String(question || "").split(/[\s,，。?？:：;；、]+/).some((term) => term.length >= 2 && value.includes(term));
}

function inferContextMethod(context) {
  const id = String(context?.id || "");
  const title = String(context?.sourceTitle || "");
  if (id.startsWith("section-")) return "section";
  if (id.startsWith("archive-") || /归档|歸檔/.test(title)) return "archive";
  if (id.startsWith("vector-")) return "vector";
  if (id.startsWith("source-keyword") || /全文关键词|全文關鍵詞/.test(title)) return "sourceKeyword";
  return "wiki";
}

function inferContextSourceType(context) {
  const title = String(context?.sourceTitle || "");
  if (/上传|uploaded|\.pdf|\.docx|\.doc|\.xlsx|\.txt|\.md/i.test(title)) return "uploaded";
  if (/归档|歸檔/.test(title)) return "archive";
  if (/网页|官网|http|www\./.test(title)) return "web";
  if (/chunk|vector/i.test(title)) return "vector";
  return "wiki";
}

async function finalizeQaResult({
  question,
  entryId,
  contexts,
  result,
  ragEvaluationService,
  observabilityService,
  retrievalTrace = null,
  strategy,
  appendAuditEvent = async () => {}
}) {
  const citations = dedupeQaCitations(Array.isArray(result.citations) ? result.citations : []);
  const answerAudit = buildQaAnswerAudit({
    question,
    answer: result.answer,
    contexts,
    citations,
    strategy,
    provenanceStatus: result.provenanceStatus
  });
  const evaluation = ragEvaluationService?.evaluateQa
    ? await ragEvaluationService.evaluateQa({ question, answer: result.answer, contexts, citations })
    : null;
  const trace = finalizeRetrievalTrace(retrievalTrace, contexts, answerAudit);
  const output = {
    ...result,
    citations,
    contexts: contexts.slice(0, 12),
    retrievalTrace: trace,
    answerAudit,
    ...(evaluation ? { evaluation } : {})
  };
  await appendAuditEvent?.("qa.answer.audit", {
    actor: "QA",
    question,
    entryId,
    intents: strategy.intents,
    coverage: answerAudit.coverage,
    warnings: answerAudit.warnings,
    expectedEvidence: answerAudit.expectedEvidence,
    missingEvidence: answerAudit.missingEvidence,
    contexts: contexts.length,
    citations: citations.length,
    engine: result.engine || "",
    requiresExternalEvidence: requiresExternalEvidence(strategy),
    ...(requiresExternalEvidence(strategy) ? { provenanceStatus: answerAudit.provenanceStatus } : {})
  });
  if (result.engine === "agentic-deepseek") {
    await appendAuditEvent?.("qa.agentic.success", {
      actor: "Agentic RAG",
      question,
      entryId,
      postAudit: true,
      coverage: answerAudit.coverage,
      warnings: answerAudit.warnings,
      citations: citations.length
    });
  }
  await observabilityService?.recordQaTrace?.({ question, entryId, contexts, result: output, evaluation, answerAudit, retrievalTrace: trace });
  return output;
}

function dedupeQaCitations(citations = []) {
  const seen = new Set();
  const output = [];
  for (const citation of citations) {
    const key = citationIdentityKey(citation);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    output.push(citation);
  }
  return output;
}

function citationIdentityKey(citation = {}) {
  const url = String(citation.url || citation.sourceUrl || citation.href || citation.link || "").trim().toLowerCase();
  if (url) return "url:" + url.replace(/#.*$/, "");
  const sourceId = String(citation.sourceId || "").trim();
  if (sourceId) return "source:" + sourceId;
  const title = String(citation.sourceTitle || citation.title || "").replace(/\s+/g, " ").trim().toLowerCase();
  return title ? "title:" + title : "";
}

module.exports = {
  buildQaAnswerAudit,
  dedupeQaCitations,
  finalizeQaResult,
  finalizeRetrievalTrace,
  inferContextMethod,
  inferContextSourceType
};
