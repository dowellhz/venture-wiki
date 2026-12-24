"use strict";

const path = require("node:path");
const { createManualEvidenceFetchCheckpoint } = require("./manual-evidence-fetch-checkpoint.js");
const { throwIfAborted } = require("../storage/jobs/job-abort.js");
const { readFile } = require("node:fs/promises");

const { parseHttpEvidenceUrls } = require("../shared/evidence-url-list.js");
const { applyFinancingIngestReopenBudget } = require("./financing-ingest-attempt-budget.js");
const { applyFinancingCandidateContract } = require("./financing-candidate-contract.js");
const { createFinancingCandidateSourceStore } = require("./financing-candidate-source-store.js");
const {
  applyRadarCompanyNameNormalization,
  cleanCell
} = require("./auto-ingest-utils.js");
const {
  RADAR_WORKFLOW_EVENTS,
  reopenRadarCandidateWorkflowPatch
} = require("../shared/radar-candidate-workflow-state-machine.js");

const DEFAULT_MAX_EVIDENCE_URLS = 5;

function createManualEvidenceUrlService(deps = {}) {
  const crawlerService = deps.crawlerService;
  const evidenceEvaluator = deps.evidenceEvaluator;
  const readFileImpl = deps.readFile || readFile;
  const now = deps.now || (() => new Date());
  const sourceDir = deps.sourceDir || path.join(deps.rootDir || process.cwd(), "data", "financing-radar-sources");
  const sourceStore = createFinancingCandidateSourceStore({
    sourceDir,
    maxSnapshotBytes: deps.sourceSnapshotMaxBytes
  });
  const storeRadarCandidateSourceText = deps.storeRadarCandidateSourceText
    || ((candidate, text, _config, options) => sourceStore.storeRadarCandidateSourceSnapshot(candidate, text, options));
  const readSourceSnapshot = deps.readSourceSnapshot || sourceStore.readRadarCandidateSourceSnapshot;

  async function supplementCandidateEvidence(candidate = {}, input = {}, config = {}, context = {}) {
    throwIfAborted(context.signal);
    const urls = parseEvidenceUrls(input.urls ?? input.urlText ?? input.url, {
      maxUrls: Math.min(20, input.maxUrls || config.manualEvidenceMaxUrls || DEFAULT_MAX_EVIDENCE_URLS)
    });
    if (!urls.length) return { ok: false, error: "请提交至少一个 http/https 来源 URL。" };
    if (!crawlerService?.fetchPublicPage) return { ok: false, error: "网页抓取服务未配置，暂不能补证据。" };

    const checkpoint = createManualEvidenceFetchCheckpoint({ candidate, urls, config, context,
      readPages: () => readExistingEvidencePages(candidate, context),
      savePages: async (pages, failures, sourceContext = context) => {
        const previous = await readExistingEvidencePages(candidate, sourceContext);
        return prepareEvidenceSource(candidate, mergeEvidencePages(previous, pages), failures, config, sourceContext);
      } });
    const restored = await checkpoint?.restore();
    const pages = restored?.pages || [];
    const failures = restored?.failures || [];
    const completed = restored?.completed || [];
    await checkpoint?.save({ pages, failures, completed });
    for (const url of urls) {
      if (completed.some(item => item.url === url)) continue;
      await checkpoint?.reserve(url, { pages, failures, completed });
      const oldFailure = failures.findIndex(item => item.url === url);
      if (oldFailure >= 0) failures.splice(oldFailure, 1);
      try {
        throwIfAborted(context.signal);
        const page = await crawlerService.fetchPublicPage(url, {
          companyName: candidate.companyName || "",
          source: "financing-radar-manual-evidence",
          signal: context.signal
        });
        const text = cleanCell(page?.text || page?.rawMarkdown || "");
        if (!isUsableManualEvidencePage(page, text, config)) {
          failures.push({ url, error: String(page?.error || "未读取到可用正文").slice(0, 500) });
        } else {
          pages.push({
            url: cleanCell(page.url || url),
            title: cleanCell(page.title || url),
            text,
            length: text.length
          });
          completed.push({ url, sourceUrl: cleanCell(page.url || url) });
        }
        throwIfAborted(context.signal);
      } catch (error) {
        if (context.signal?.aborted || error.name === "AbortError") {
          error.partialEvidence = { pages: structuredClone(pages), failures: structuredClone(failures) };
          try { await checkpoint?.retain({ pages, failures, completed }); }
          catch (retentionError) {
            error.retentionError = retentionError.retentionError || retentionError.message || String(retentionError);
            if (retentionError.retentionReceipt) error.retentionReceipt = retentionError.retentionReceipt;
          }
          throw error;
        }
        failures.push({ url, error: String(error?.message || error).slice(0, 500) });
      }
      await checkpoint?.save({ pages, failures, completed });
    }

    if (!pages.length) {
      return {
        ok: false,
        error: `提交的 ${urls.length} 个 URL 都未读取到可用正文。`,
        failures
      };
    }

    return evaluateAndPatchCandidate(candidate, pages, failures, config, context);
  }

  async function reevaluateCandidateEvidence(candidate = {}, config = {}, context = {}) {
    throwIfAborted(context.signal);
    if (context.persistReevaluationRequest) {
      const saved = await context.persistReevaluationRequest();
      if (saved?.ok !== true) throw new Error(saved?.error || "重评请求保存未确认");
    }
    const pages = await readExistingEvidencePages(candidate, context);
    if (!pages.length) return { ok: false, error: "没有可重新评估的已保存来源正文。" };
    return evaluateAndPatchCandidate(candidate, pages, [], config, context);
  }

  async function evaluateAndPatchCandidate(candidate, submittedPages, failures, config, context) {
    throwIfAborted(context.signal);
    const previousPages = await readExistingEvidencePages(candidate, context);
    const pages = mergeEvidencePages(previousPages, submittedPages);
    if (!evidenceEvaluator?.evaluate) return { ok: false, error: "结构化证据评估服务未配置。" };
    const manualEvidenceBundleChars = Math.max(Number(config.candidateSourceTextChars || 0), Number(config.manualEvidenceBundleChars || 20000));
    const preparedText = buildCombinedSourceText(pages);
    const preparedCandidate = await prepareEvidenceSource(candidate, pages, failures, config, context);
    const prepared = { ref: preparedCandidate.sourceTextRef, snapshot: preparedCandidate.sourceTextSnapshot,
      truncated: preparedCandidate.sourceTextTruncated };
    let evaluation;
    try {
      // The owning workflow must acknowledge the source reference before spending model budget.
      if (context.persistPreparedEvidence) {
        const acknowledged = await context.persistPreparedEvidence(preparedCandidate);
        if (acknowledged?.ok !== true) throw new Error(acknowledged?.error || "补充来源保存未确认");
      }
      throwIfAborted(context.signal);
      evaluation = await evidenceEvaluator.evaluate(candidate, pages, config, context);
      throwIfAborted(context.signal);
    } catch (error) {
      error.preparedEvidence = { candidate: preparedCandidate, pages, failures };
      throw error;
    }
    const orderedPages = orderEvidencePages(pages, evaluation.supportingSourceUrls);
    const fullSourceText = buildCombinedSourceText(orderedPages);
    const primary = orderedPages[0];
    const correctedCandidate = applySupportedFinancingFacts(candidate, evaluation);
    const preview = buildEvaluationPreview(correctedCandidate, evaluation, config);
    const stored = fullSourceText === preparedText ? prepared : await storeRadarCandidateSourceText(
      { ...candidate, sourceUrl: primary.url },
      fullSourceText,
      { ...config, candidateSourceTextChars: manualEvidenceBundleChars },
      { signal: context.signal, retentionIdentity: context.getEvidenceRetentionIdentity?.(), retentionProgress: context.sourceRetentionProgress }
    );
    const patched = applyFinancingCandidateContract(applyRadarCompanyNameNormalization({
      ...correctedCandidate,
      sourceUrl: primary.url || candidate.sourceUrl || "",
      sourceTitle: primary.title || candidate.sourceTitle || "",
      sourceText: preview,
      summary: preview,
      sourceTextRef: stored.ref,
      sourceTextSnapshot: stored.snapshot || null,
      sourceTextTruncated: stored.truncated,
      manualEvidenceUrls: mergeManualEvidenceUrls(candidate.manualEvidenceUrls, pages, failures, now().toISOString(), evaluation),
      manualEvidenceEvaluation: evaluation,
      manualEvidenceEvaluationStatus: evaluation.status,
      manualEvidenceEvaluationError: evaluation.error || "",
      sourceEvidenceHydrationStatus: evaluation.ready ? "succeeded" : "manual_evidence_insufficient",
      sourceEvidenceHydratedAt: now().toISOString(),
      sourceEvidenceHydrationError: "",
      sourceEvidenceHydrationNextRetryAt: "",
      autoIngestStatus: "",
      autoIngestDisposition: "",
      autoIngestFailureCategory: "",
      autoIngestAt: "",
      autoIngestEntryId: candidate.autoIngestEntryId || "",
      autoIngestJobId: "",
      autoIngestError: "",
      autoIngestNextRetryAt: "",
      updatedAt: now().toISOString()
    }).candidate);
    const ready = evaluation.status === "succeeded" && evaluation.ready === true;
    const workflowPatch = reopenRadarCandidateWorkflowPatch(
      patched,
      ready ? RADAR_WORKFLOW_EVENTS.EVIDENCE_READY : RADAR_WORKFLOW_EVENTS.MANUAL_REVIEW_REQUIRED,
      ready ? {} : { blockingCode: "structured_evidence_insufficient" }
    );
    return {
      ok: true,
      candidate: ready ? applyFinancingIngestReopenBudget({ ...patched, ...workflowPatch }, config, now().toISOString()) : {
        ...patched,
        ...workflowPatch,
        sourceEvidenceHydrationStatus: "manual_evidence_insufficient",
        sourceEvidenceHydrationError: evaluation.status === "failed"
          ? `用户补充 URL 已保存，但结构化证据评估失败：${evaluation.error || "未知错误"}`
          : `用户补充 URL 已保存，但仍缺少：${evaluation.missing?.join("、") || "可核验业务或融资事实"}。`
      },
      urls: submittedPages.map((page) => page.url),
      pages: submittedPages,
      failures,
      evaluation,
      ready
    };
  }

  async function prepareEvidenceSource(candidate, pages, failures, config, context) {
    const storageConfig = { ...config, candidateSourceTextChars: Math.max(Number(config.candidateSourceTextChars || 0), Number(config.manualEvidenceBundleChars || 20000)) };
    const stored = await storeRadarCandidateSourceText(candidate, buildCombinedSourceText(pages), storageConfig, { signal: context.signal, retentionIdentity: context.getEvidenceRetentionIdentity?.(), retentionProgress: context.sourceRetentionProgress });
    return { ...candidate, sourceTextRef: stored.ref, sourceTextSnapshot: stored.snapshot || null,
      sourceTextTruncated: stored.truncated, manualEvidenceEvaluationStatus: "pending",
      manualEvidenceUrls: mergeManualEvidenceUrls(candidate.manualEvidenceUrls, pages, failures, now().toISOString()) };
  }

  async function readExistingEvidencePages(candidate = {}, context = {}) {
    if (candidate.sourceTextSnapshot) {
      if (candidate.sourceTextSnapshot.ref !== candidate.sourceTextRef) throw new Error("来源快照与候选引用不一致");
      return parseCombinedSourceText(await readSourceSnapshot(candidate.sourceTextSnapshot, { signal: context.signal }));
    }
    const ref = String(candidate.sourceTextRef || "").trim();
    if (!ref.startsWith("financing-radar-sources/")) return [];
    const fullPath = path.resolve(path.dirname(sourceDir), ref);
    if (!fullPath.startsWith(`${path.resolve(sourceDir)}${path.sep}`)) return [];
    try { return parseCombinedSourceText(await readFileImpl(fullPath, "utf-8")); }
    catch { return []; }
  }

  return {
    readSourceSnapshot,
    reevaluateCandidateEvidence,
    supplementCandidateEvidence
  };
}

function parseEvidenceUrls(value, options = {}) {
  return parseHttpEvidenceUrls(value, {
    maxUrls: options.maxUrls || DEFAULT_MAX_EVIDENCE_URLS
  });
}

function buildCombinedSourceText(pages = []) {
  return pages.map((page, index) => [
    `[补充来源${index + 1}] ${page.title || page.url || "用户补充来源"}`,
    `URL：${page.url || ""}`,
    `正文：${page.text || ""}`
  ].filter(Boolean).join("\n")).join("\n\n");
}

function parseCombinedSourceText(value = "") {
  const chunks = String(value || "").split(/(?=\[补充来源\d+\]\s)/).map((item) => item.trim()).filter(Boolean);
  return chunks.map((chunk) => {
    const match = chunk.match(/^\[补充来源\d+\]\s*([\s\S]*?)\s+URL[：:]\s*(https?:\/\/\S+)(?:\s+正文[：:]\s*)?([\s\S]*)$/i);
    if (!match) return null;
    const text = cleanCell(match[3]);
    return {
      url: cleanCell(match[2]),
      title: cleanCell(match[1]),
      text,
      length: text.length
    };
  }).filter((page) => page?.url && page.text);
}

function mergeEvidencePages(existing = [], incoming = []) {
  const byUrl = new Map();
  for (const page of [...existing, ...incoming]) {
    if (page?.url && page?.text) byUrl.set(page.url, page);
  }
  return Array.from(byUrl.values()).slice(-20);
}

function orderEvidencePages(pages = [], supportingUrls = []) {
  const order = new Map((supportingUrls || []).map((url, index) => [url, index]));
  return [...pages].sort((left, right) => {
    const leftRank = order.has(left.url) ? order.get(left.url) : Number.MAX_SAFE_INTEGER;
    const rightRank = order.has(right.url) ? order.get(right.url) : Number.MAX_SAFE_INTEGER;
    if (leftRank !== rightRank) return leftRank - rightRank;
    return Number(right.length || 0) - Number(left.length || 0);
  });
}

function buildEvaluationPreview(candidate = {}, evaluation = {}, config = {}) {
  const lines = [];
  const business = evaluation.businessDefinition || {};
  if (business.supported) lines.push(`公司业务：${business.fact || business.evidence}（来源：${business.sourceUrl}）`);
  for (const [key, label] of Object.entries({ date: "融资日期", round: "融资轮次", amount: "融资金额", investors: "投资方" })) {
    const fact = evaluation.financingFacts?.[key] || {};
    if (fact.supported) lines.push(`${label}：${fact.value || fact.evidence}（来源：${fact.sourceUrl}）`);
  }
  const fallback = [candidate.summary, candidate.sourceTitle].map(cleanCell).filter(Boolean).join(" ");
  return cleanCell(lines.join("\n") || fallback).slice(0, Math.max(100, Number(config.candidateSourcePreviewChars || 800)));
}

function applySupportedFinancingFacts(candidate = {}, evaluation = {}) {
  if (evaluation.status !== "succeeded" || evaluation.companyMatch !== true) return { ...candidate };
  const next = { ...candidate };
  const fieldMap = {
    date: "financingDate",
    round: "round",
    amount: "amount",
    investors: "investors"
  };
  for (const [factName, candidateField] of Object.entries(fieldMap)) {
    if (!Object.prototype.hasOwnProperty.call(evaluation.financingFacts || {}, factName)) continue;
    const fact = evaluation.financingFacts[factName] || {};
    next[candidateField] = fact.supported === true ? cleanCell(fact.value) : "";
  }
  return next;
}

function isUsableManualEvidencePage(page = {}, text = "", config = {}) {
  const normalized = cleanCell(text);
  const minChars = Math.max(40, Number(config.manualEvidenceMinPageChars || 80));
  if (normalized.length < minChars) return false;
  const title = cleanCell(page.title);
  if (normalized.length < 300 && /请稍候|安全验证|验证码|访问异常|登录后查看|security check/i.test(`${title} ${normalized}`)) return false;
  return true;
}

function mergeManualEvidenceUrls(existing = [], pages = [], failures = [], fetchedAt = "", evaluation = {}) {
  const byUrl = new Map();
  const rejectedByUrl = new Map((evaluation.rejectedSources || []).map((item) => [item.url, item.reason]));
  for (const item of Array.isArray(existing) ? existing : []) {
    if (item?.url) byUrl.set(item.url, item);
  }
  for (const page of pages) {
    if (!page.url) continue;
    byUrl.set(page.url, {
      url: page.url,
      title: page.title || "",
      status: "fetched",
      textLength: page.length || 0,
      evaluationStatus: rejectedByUrl.has(page.url) ? "rejected" : (evaluation.supportingSourceUrls?.includes(page.url) ? "supporting" : "usable"),
      evaluationReason: rejectedByUrl.get(page.url) || "",
      fetchedAt
    });
  }
  for (const failure of failures) {
    if (!failure.url) continue;
    byUrl.set(failure.url, {
      url: failure.url,
      title: "",
      status: "failed",
      error: cleanCell(failure.error),
      fetchedAt
    });
  }
  return Array.from(byUrl.values()).slice(-20);
}

module.exports = {
  DEFAULT_MAX_EVIDENCE_URLS,
  applySupportedFinancingFacts,
  buildEvaluationPreview,
  buildCombinedSourceText,
  createManualEvidenceUrlService,
  isUsableManualEvidencePage,
  mergeEvidencePages,
  orderEvidencePages,
  parseCombinedSourceText,
  parseEvidenceUrls
};
