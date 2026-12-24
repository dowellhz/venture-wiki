"use strict";

const { Result } = require("../shared/result.js");
const { parseHttpEvidenceUrls } = require("../shared/evidence-url-list.js");
const { normalizeText } = require("./candidate-utils.js");
const { normalizeUrlForCompare } = require("./enrichment/source-relevance-service.js");

const DEFAULT_MAX_EVIDENCE_URLS = 5;

function createUsCompanyManualEvidenceUrlService({
  crawlerService = null,
  now = () => new Date().toISOString()
} = {}) {
  async function supplementCandidate(candidate = {}, input = {}) {
    const urls = parseHttpEvidenceUrls(input.urls ?? input.urlText ?? input.url, {
      maxUrls: input.maxUrls || DEFAULT_MAX_EVIDENCE_URLS
    });
    if (!urls.length) return Result.fail("请提交至少一个 http/https 来源 URL。");
    if (!crawlerService?.fetchPublicPage) return Result.fail("网页抓取服务未配置，暂不能补充来源。");

    const fetchedAt = now();
    const pages = [];
    const attempts = [];
    for (const url of urls) {
      const result = await fetchEvidencePage(candidate, url);
      attempts.push({ ...result.attempt, fetchedAt });
      if (result.page) pages.push(result.page);
    }
    const manualSourcePages = mergeManualSourcePages(candidate.manualSourcePages, pages);
    return Result.ok({
      candidate: {
        ...candidate,
        manualSourcePages,
        manualEvidenceUrls: mergeManualEvidenceAttempts(candidate.manualEvidenceUrls, attempts),
        updatedAt: fetchedAt
      },
      urls,
      pages,
      attempts
    });
  }

  async function fetchEvidencePage(candidate, url) {
    try {
      const fetched = await crawlerService.fetchPublicPage(url, {
        companyName: candidate.nameEn || candidate.companyName || "",
        source: "us-company-radar-manual-evidence"
      });
      const text = normalizeText(fetched?.text || fetched?.rawMarkdown || "");
      if (!isUsableEvidencePage(fetched, text)) {
        return {
          attempt: {
            url,
            title: normalizeText(fetched?.title || ""),
            status: "failed",
            error: fetched?.error || "未读取到可用正文"
          }
        };
      }
      const page = {
        url: String(fetched.url || url).trim(),
        title: normalizeText(fetched.title || url),
        rawText: text,
        publishedAt: String(fetched.publishedAt || "").trim(),
        sourceOrigin: "manual"
      };
      return {
        page,
        attempt: {
          url: page.url,
          title: page.title,
          status: "fetched",
          evaluationStatus: "pending",
          textLength: page.rawText.length,
          error: ""
        }
      };
    } catch (error) {
      return {
        attempt: {
          url,
          title: "",
          status: "failed",
          error: error?.message || String(error)
        }
      };
    }
  }

  return { supplementCandidate };
}

function isUsableEvidencePage(page = {}, text = "") {
  const value = normalizeText(text);
  if (value.length < 80) return false;
  const title = normalizeText(page.title || "");
  return !(value.length < 300 && /\b(captcha|access denied|forbidden|security check|enable javascript)\b/i.test(`${title} ${value}`));
}

function mergeManualSourcePages(existing = [], incoming = []) {
  const byUrl = new Map();
  for (const page of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    const key = normalizeUrlForCompare(page?.url || "");
    if (key && page?.rawText) byUrl.set(key, page);
  }
  return Array.from(byUrl.values()).slice(-10);
}

function mergeManualEvidenceAttempts(existing = [], incoming = []) {
  const byUrl = new Map();
  for (const item of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    const key = normalizeUrlForCompare(item?.url || "");
    if (key) byUrl.set(key, item);
  }
  return Array.from(byUrl.values()).slice(-20);
}

function evaluateManualEvidenceUrls(items = [], classifications = []) {
  const byUrl = new Map((Array.isArray(classifications) ? classifications : [])
    .map((item) => [normalizeUrlForCompare(item?.url || ""), item])
    .filter(([key]) => key));
  return (Array.isArray(items) ? items : []).map((item) => {
    if (item?.status !== "fetched") return item;
    const classification = byUrl.get(normalizeUrlForCompare(item.url || ""));
    if (!classification) return { ...item, evaluationStatus: "not_evaluated" };
    if (classification.blocked) {
      return { ...item, evaluationStatus: "rejected", evaluationReason: "来源被安全规则拦截" };
    }
    if (classification.relevant === false) {
      return { ...item, evaluationStatus: "rejected", evaluationReason: "内容与目标公司不匹配" };
    }
    return {
      ...item,
      evaluationStatus: "supporting",
      evaluationReason: "",
      sourceType: classification.sourceType || "",
      sourceStrength: classification.sourceStrength || ""
    };
  });
}

module.exports = {
  DEFAULT_MAX_EVIDENCE_URLS,
  createUsCompanyManualEvidenceUrlService,
  evaluateManualEvidenceUrls,
  isUsableEvidencePage,
  mergeManualEvidenceAttempts,
  mergeManualSourcePages
};
