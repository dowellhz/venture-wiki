"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { extractUrlsFromText } = require("./industry-research-report-utils.js");
const { isVerifiedFetchedPage } = require("../crawler/github-repository-source-service.js");

function createIndustryResearchSourceService({
  crawlerService,
  githubRepositorySourceService,
  researchAuditService = null,
  appendAuditEvent,
  now = () => new Date().toISOString(),
  minContentLength = 120,
  maxUrls = 12
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function fetchSeedSources(input = {}, context = {}) {
    const urls = extractResearchSeedUrls(input);
    if (!urls.length) return Result.ok({ urls: [], pages: [], attempts: [], failures: [] });
    const result = await fetchUrls(urls, context);
    if (!result.pages.length) {
      await audit.record("industry.research.seed_fetch.failed", {
        actor: "行业研究来源抓取",
        title: input.title || "",
        urls,
        failures: result.failures
      });
      return Result.fail("输入中的 URL 未抓取到可核验正文", result);
    }
    const reviewed = await reviewFetchedPages({
      researchAuditService,
      title: input.title,
      researchTemplate: input.researchTemplate,
      planning: input.planning,
      pages: result.pages,
      context
    });
    if (!reviewed.ok || !reviewed.acceptedPages.length) {
      const error = reviewed.error || "输入 URL 与研究主题不相关，已从研究证据中排除";
      await audit.record("industry.research.seed_relevance.failed", {
        actor: "行业研究来源审计",
        title: input.title || "",
        urls,
        reason: error,
        rejectedSources: reviewed.rejectedPages?.map(sourceReviewSummary) || []
      });
      return Result.ok({
        ...result,
        pages: [],
        relevanceError: reviewed.ok ? "" : error,
        rejectedPages: reviewed.rejectedPages || result.pages,
        relevanceReviews: reviewed.sourceReviews || []
      });
    }
    await audit.record("industry.research.seed_fetch.complete", {
      actor: "行业研究来源抓取",
      title: input.title || "",
      urlCount: urls.length,
      sourceCount: reviewed.acceptedPages.length,
      rejectedSourceCount: reviewed.rejectedPages.length
    });
    return Result.ok({
      ...result,
      pages: reviewed.acceptedPages,
      rejectedPages: reviewed.rejectedPages,
      relevanceReviews: reviewed.sourceReviews,
      sectionCoverage: reviewed.sectionCoverage,
      factFindings: reviewed.factFindings || [],
      reportIntegrity: reviewed.reportIntegrity
    });
  }

  async function hydrateResearchSources(sources = [], options = {}, context = {}) {
    const verifiedPages = dedupePages(options.verifiedPages || []).filter((page) => (
      isUsableFetchedPage(page, minContentLength)
    ));
    const urls = dedupeUrls((Array.isArray(sources) ? sources : [])
      .map((source) => typeof source === "string" ? source : source?.url || source?.href || source?.link)
      .filter(Boolean));
    const existingUrls = new Set(verifiedPages.map((page) => normalizeUrl(page.url)).filter(Boolean));
    const pendingUrls = urls.filter((url) => !existingUrls.has(normalizeUrl(url)));
    const fetched = await fetchUrls(pendingUrls, context, verifiedPages.length);
    const fetchedPages = dedupePages([...verifiedPages, ...fetched.pages]).filter((page) => (
      isUsableFetchedPage(page, minContentLength)
    ));
    const reviewed = await reviewFetchedPages({
      researchAuditService,
      title: options.title,
      researchTemplate: options.researchTemplate,
      planning: options.planning,
      report: options.report,
      pages: fetchedPages,
      context
    });
    const pages = reviewed.ok ? reviewed.acceptedPages : [];
    await audit.record("industry.research.sources_hydrated", {
      actor: "行业研究来源抓取",
      requestedUrls: urls.length,
      verifiedSources: pages.length,
      rejectedSources: reviewed.rejectedPages?.length || fetchedPages.length,
      failedUrls: fetched.failures.length,
      relevanceAuditOk: reviewed.ok
    });
    return Result.ok({
      urls,
      pages,
      rejectedPages: reviewed.rejectedPages || fetchedPages,
      relevanceReviews: reviewed.sourceReviews || [],
      relevanceError: reviewed.ok ? "" : reviewed.error,
      sectionCoverage: reviewed.sectionCoverage || emptySectionCoverage(options.planning),
      factFindings: reviewed.factFindings || [],
      reportIntegrity: reviewed.reportIntegrity,
      attempts: [...(options.attempts || []), ...fetched.attempts],
      failures: fetched.failures
    });
  }

  async function fetchUrls(urls = [], context = {}, usedSlots = 0) {
    const pages = [];
    const attempts = [];
    const failures = [];
    const repositories = new Set();
    const limit = Math.max(0, maxUrls - usedSlots);
    for (const url of dedupeUrls(urls).slice(0, limit)) {
      if (githubRepositorySourceService?.supports?.(url)) {
        const repositoryResult = await githubRepositorySourceService.fetchRepository(url, context);
        attempts.push(...(repositoryResult.attempts || []));
        if (!repositoryResult.ok) {
          failures.push({ url, error: repositoryResult.error || "GitHub repository fetch failed" });
          continue;
        }
        const repositoryKey = String(repositoryResult.repository || "").toLowerCase();
        if (repositoryKey && repositories.has(repositoryKey)) continue;
        if (repositoryKey) repositories.add(repositoryKey);
        pages.push(...(repositoryResult.pages || []));
        continue;
      }
      const fetched = await fetchGenericPage(url, context);
      attempts.push(fetched.attempt);
      if (fetched.page) pages.push(fetched.page);
      else failures.push({ url, error: fetched.attempt.error });
    }
    return { pages: dedupePages(pages), attempts, failures };
  }

  async function fetchGenericPage(url, context = {}) {
    const fetchedAt = now();
    try {
      const result = await crawlerService?.fetchPublicPage?.(url, context);
      const content = String(result?.rawMarkdown || result?.text || "").trim();
      const page = {
        ...result,
        url: result?.url || url,
        rawText: String(result?.text || result?.rawMarkdown || "").trim(),
        rawMarkdown: content,
        fetchStatus: content.length >= minContentLength ? "fetched" : "failed",
        httpStatus: content.length >= minContentLength ? Number(result?.httpStatus || 200) : Number(result?.httpStatus || 0),
        fetchedAt,
        contentHash: content ? hashContent(result?.url || url, content) : "",
        sourceKind: "public_webpage",
        extractionEngine: result?.extractionEngine || "public-page-fetcher"
      };
      if (!isUsableFetchedPage(page, minContentLength)) {
        return {
          page: null,
          attempt: createAttempt(url, false, fetchedAt, result?.error || "网页正文为空或受到工具提示污染", page.httpStatus)
        };
      }
      return { page, attempt: createAttempt(url, true, fetchedAt, "", page.httpStatus) };
    } catch (error) {
      if (context.signal?.aborted) throw error;
      return {
        page: null,
        attempt: createAttempt(url, false, fetchedAt, error.message || String(error), 0)
      };
    }
  }

  return { fetchSeedSources, hydrateResearchSources };
}

async function reviewFetchedPages({
  researchAuditService,
  title = "",
  researchTemplate = "",
  planning = null,
  report = "",
  pages = [],
  context = {}
} = {}) {
  if (!researchAuditService?.auditResearch) {
    return Result.fail("行业研究证据审计服务未配置", {
      acceptedPages: [],
      rejectedPages: pages,
      sourceReviews: [],
      reportIntegrity: unavailableReportIntegrity(report)
    });
  }
  const reviewed = await researchAuditService.auditResearch({
    title,
    researchTemplate,
    planning,
    report,
    pages
  }, context);
  if (reviewed.ok) return reviewed;
  return Result.fail(reviewed.error || "行业研究证据审计失败", {
    acceptedPages: [],
    rejectedPages: reviewed.rejectedPages || pages,
    sourceReviews: reviewed.sourceReviews || [],
    reportIntegrity: reviewed.reportIntegrity || unavailableReportIntegrity(report)
  });
}

function extractResearchSeedUrls(input = {}) {
  const requirements = Array.isArray(input.researchRequirements)
    ? input.researchRequirements.join("\n")
    : String(input.researchRequirements || "");
  return dedupeUrls(extractUrlsFromText([input.title || "", requirements].join("\n")));
}

function isUsableFetchedPage(page = {}, minContentLength = 120) {
  if (!isVerifiedFetchedPage(page, minContentLength)) return false;
  const content = String(page.rawMarkdown || page.rawText || page.text || "");
  return !looksLikeToolPrompt(content);
}

function looksLikeToolPrompt(value = "") {
  const text = String(value || "");
  return [
    /<[^>]*(?:DSML|tool_calls|invoke\s+name=)[^>]*>/i,
    /\bConductResearch\b/,
    /\bresearch_topic\b/,
    /请(?:直接)?访问并分析以下\s*GitHub\s*仓库/u
  ].some((pattern) => pattern.test(text));
}

function createAttempt(url, ok, fetchedAt, error = "", httpStatus = 0) {
  return {
    url,
    status: ok ? "accepted" : "failed",
    fetchStatus: ok ? "fetched" : "failed",
    httpStatus,
    error,
    fetchedAt,
    lineage: { originalUrl: url }
  };
}

function hashContent(url, content) {
  return createHash("sha256").update(`${url}\n${content}`).digest("hex");
}

function dedupeUrls(urls = []) {
  const seen = new Set();
  return (Array.isArray(urls) ? urls : []).map((url) => String(url || "").trim()).filter((url) => {
    const key = normalizeUrl(url);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function dedupePages(pages = []) {
  const seen = new Set();
  return (Array.isArray(pages) ? pages : []).filter((page) => {
    const key = `${normalizeUrl(page?.url)}:${String(page?.sourceKind || "")}`;
    if (!key || key === ":" || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeUrl(value = "") {
  try {
    const url = new URL(String(value || "").trim());
    url.hash = "";
    return url.toString().replace(/\/+$/, "").toLowerCase();
  } catch {
    return "";
  }
}

function sourceReviewSummary(page = {}) {
  return {
    url: page.url || "",
    title: page.title || "",
    confidence: page.relevanceReview?.confidence || 0,
    reason: page.relevanceReview?.reason || ""
  };
}

function unavailableReportIntegrity(report = "") {
  return {
    available: false,
    skipped: !String(report || "").trim(),
    complete: false,
    blocking: Boolean(String(report || "").trim()),
    confidence: 0,
    findings: [],
    reason: "行业研究证据审计服务不可用"
  };
}

function emptySectionCoverage(planning) {
  const sections = Array.isArray(planning?.sections) ? planning.sections : [];
  return {
    total: sections.length,
    covered: 0,
    sections: sections.map((section) => ({
      sectionId: section.id,
      title: section.title || "",
      claimRisk: section.claimRisk || "medium",
      supportingSourceIndexes: [],
      covered: false
    }))
  };
}

module.exports = {
  createIndustryResearchSourceService,
  extractResearchSeedUrls,
  isUsableFetchedPage,
  looksLikeToolPrompt,
  reviewFetchedPages
};
