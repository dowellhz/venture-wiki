"use strict";

const { Result } = require("../../shared/result.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const {
  DISCOVERY_SEED_SOURCE_ROLE,
  isCompanyDiscoverySeed
} = require("../../shared/company-source-role.js");

const DEFAULT_PROFILE_QUERY_LIMIT = 8;

function createCompanyProfileFirstResearchService({
  appendAuditEvent = async () => {},
  minReadableBodyLength = 20
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function researchDiscoverySeed({
    material = {},
    companyName = "",
    researchPlan = {},
    crawlerService = null,
    context = {}
  } = {}) {
    if (!isDiscoverySeedMaterial(material)) return Result.ok(emptyProfileResearch(false));
    const queries = selectProfileQueries(researchPlan.queries);
    if (!companyName || !queries.length || !crawlerService?.fetchCompanyInfoByQueries) {
      return Result.fail("发现源缺少公司名、检索计划或搜索服务", {
        ...emptyProfileResearch(true),
        queries
      });
    }

    context.reportProgress?.({
      stage: "public-enrichment",
      stageIndex: 1,
      message: `融资雷达仅用于发现「${companyName}」，正在先检索完整公司资料。`,
      detail: queries.map((item) => item.query).join("；")
    });
    await safeAudit(audit, "research.profile_first.started", {
      actor: "融资雷达资料研究",
      companyName,
      sourceRole: DISCOVERY_SEED_SOURCE_ROLE,
      queries: queries.map((item) => ({
        group: item.group || item.researchGroup || item.key || "",
        intendedFields: item.intendedFields || [],
        query: item.query
      }))
    });

    try {
      const fetched = await crawlerService.fetchCompanyInfoByQueries(companyName, queries, {
        ...context,
        queryLimit: queries.length,
        targetUsablePages: Math.min(4, queries.length),
        preferSectionKey: true
      });
      const pages = Array.isArray(fetched.pages) ? fetched.pages : [];
      const usablePages = pages.filter((page) => readPageBody(page).length >= minReadableBodyLength);
      const result = {
        attempted: true,
        queries,
        pages,
        urls: uniqueStrings([
          ...(Array.isArray(fetched.urls) ? fetched.urls : []),
          ...pages.map((page) => page?.url)
        ]),
        text: String(fetched.text || fetched.sourceText || "").trim(),
        evidenceReady: usablePages.length > 0,
        usablePageCount: usablePages.length
      };
      await safeAudit(audit, "research.profile_first.completed", {
        actor: "融资雷达资料研究",
        companyName,
        queries: queries.length,
        pages: pages.length,
        usablePages: usablePages.length,
        evidenceReady: result.evidenceReady
      });
      return Result.ok(result);
    } catch (error) {
      await safeAudit(audit, "research.profile_first.failed", {
        actor: "融资雷达资料研究",
        companyName,
        queries: queries.map((item) => item.query),
        reason: error?.message || String(error)
      });
      context.reportProgress?.({
        stage: "public-enrichment",
        stageIndex: 1,
        status: "warn",
        message: "完整公司资料首轮检索失败，正在使用通用搜索继续补证。",
        detail: error?.message || String(error)
      });
      return Result.fail(error, {
        ...emptyProfileResearch(true),
        queries
      });
    }
  }

  return { researchDiscoverySeed };
}

function isDiscoverySeedMaterial(material = {}) {
  return isCompanyDiscoverySeed(material);
}

function selectProfileQueries(queries = [], limit = DEFAULT_PROFILE_QUERY_LIMIT) {
  const seenGroups = new Set();
  return (Array.isArray(queries) ? queries : []).filter((item) => {
    const query = String(item?.query || "").replace(/\s+/g, " ").trim();
    const group = String(item?.group || item?.researchGroup || item?.key || item?.section || query).trim();
    if (!query || seenGroups.has(group)) return false;
    seenGroups.add(group);
    return true;
  }).slice(0, Math.max(1, Number(limit) || DEFAULT_PROFILE_QUERY_LIMIT));
}

function readPageBody(page = {}) {
  return String(page.rawText || page.rawMarkdown || page.fullText || page.searchSummary || "").trim();
}

function emptyProfileResearch(attempted) {
  return {
    attempted,
    queries: [],
    pages: [],
    urls: [],
    text: "",
    evidenceReady: false,
    usablePageCount: 0
  };
}

async function safeAudit(audit, type, detail) {
  try {
    await audit.record(type, detail);
  } catch {
    // Observability failures must not discard already collected research evidence.
  }
}

function uniqueStrings(values = []) {
  return Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)));
}

module.exports = {
  DEFAULT_PROFILE_QUERY_LIMIT,
  DISCOVERY_SEED_SOURCE_ROLE,
  createCompanyProfileFirstResearchService,
  isDiscoverySeedMaterial,
  selectProfileQueries
};
