const { createUsCompanyPipelineDraftViewService } = require("./pipeline-draft-view-service.js");
const { Result } = require("../shared/result.js");
const { createUsCompanyRadarService } = require("./radar-service.js");
const { createUsCompanyAdminRuntimeServices } = require("./radar-runtime-services.js");
const { createUsCompanyDetailService, projectUsCompanyDetailForPage } = require("./detail-service.js");
const { createUsCompanyDirectoryService } = require("./directory-service.js");
const { createEntryPdfService } = require("../report/entry-pdf-service.js");
const { buildUsCompanyVersionSnapshot, summarizeUsCompanyVersionDiff } = require("./funding/funding-version-service.js");
const { createUsCompanyUpdateService } = require("./update-service.js");
const { createUsCompanyRadarScanJobService } = require("./admin-radar-scan-job-service.js");
const {
  createUsCompanyRadarSearchPortFromCrawler
} = require("../crawler/us-company-radar-search-port.js");
const {
  composeUsCompanySourceSupplementService
} = require("./source-supplement-composition.js");
const { createSourceProcessingService } = require("../source-processing/source-processing-service.js");
const {
  createCompanyProfileV2RuntimeOptions
} = require("../shared-company/company-profile-mode-service.js");
const { writeJsonResult, resolveResultHttpStatus } = require("../shared/result-http.js");

function createUsCompanyRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  readState,
  writeState,
  postgresWikiStore = null,
  crawlerService = null,
  searchPort = null,
  profileRefreshSearchPort = null,
  modelAnalysisService = null,
  enqueuePersistedJob = null,
  startBackgroundJob = null,
  getJobStatus = null,
  appendAuditEvent = async () => {},
  contentRelationService = null,
  usCompanyDirectoryStateReader = null,
  usCompanyProfileService = null,
  pipelineConfig = {},
  usCompanyRadarAdminService: configuredRadarAdminService = null,
  companyProfileV2Config = { mode: "write" },
  onBeforeHandle = null,
  onConfigSaved = null
} = {}) {
  const resolvedRadarSearchPort = searchPort
    || createUsCompanyRadarSearchPortFromCrawler({ crawlerService });
  const sourceProcessingService = createSourceProcessingService({ repository: postgresWikiStore });
  const companyProfileV2Options = createCompanyProfileV2RuntimeOptions({
    config: companyProfileV2Config,
    appendAuditEvent,
    library: "overseas"
  });
  const radarRuntime = configuredRadarAdminService ? null : createUsCompanyAdminRuntimeServices({
    searchPort: resolvedRadarSearchPort,
    crawlerService,
    profileRefreshSearchPort,
    repository: postgresWikiStore,
    modelAnalysisService,
    sourceProcessingService,
    appendAuditEvent,
    profileService: usCompanyProfileService
  });
  const usCompanyRadarAdminService = configuredRadarAdminService || createUsCompanyRadarService({
    readState,
    writeState,
    postgresWikiStore,
    enqueuePersistedJob,
    readIngestJob: (jobId, options = {}) => getJobStatus?.({ jobId, ...options }),
    appendAuditEvent,
    usCompanyDirectoryStateReader,
    discoveryService: radarRuntime.discoveryService,
    enrichmentService: radarRuntime.enrichmentService,
    profileService: radarRuntime.profileService,
    profileSourceCompletionService: radarRuntime.profileSourceCompletionService,
    manualEvidenceUrlService: radarRuntime.manualEvidenceUrlService,
    classifyCompanyDirectory: modelAnalysisService?.classifyCompanyDirectory
      ? (company, taxonomy, context) => modelAnalysisService.classifyCompanyDirectory(company, taxonomy, context)
      : null,
    contentRelationService,
    companyProfileV2Options,
    searchPort: resolvedRadarSearchPort
  });
  const usCompanyDetailService = createUsCompanyDetailService({
    usCompanyStore: postgresWikiStore,
    sourceProcessingService
  });
  const usCompanyUpdateService = createUsCompanyUpdateService({
    store: postgresWikiStore,
    detailService: usCompanyDetailService,
    classifyCompanyDirectory: modelAnalysisService?.classifyCompanyDirectory
      ? (company, taxonomy, context) => modelAnalysisService.classifyCompanyDirectory(company, taxonomy, context)
      : null,
    appendAuditEvent
  });
  const usCompanySourceSupplementService = composeUsCompanySourceSupplementService({
    pipelineConfig,
    store: postgresWikiStore,
    crawlerService,
    searchPort: resolvedRadarSearchPort,
    profileRefreshSearchPort,
    modelAnalysisService,
    usCompanyProfileService: usCompanyProfileService || radarRuntime?.profileService,
    sourceProcessingService,
    appendAuditEvent,
    companyProfileV2Options
  });
  const usCompanyDirectoryService = createUsCompanyDirectoryService({
    usCompanyStore: postgresWikiStore,
    usCompanyDirectoryStateReader
  });
  const usCompanyPdfService = createUsCompanyPdfService({ readState, appendAuditEvent, usCompanyDetailService });
  const usCompanyRadarActionService = createUsCompanyRadarScanJobService({
    runAction: (payload) => usCompanyRadarAdminService.runAction(payload),
    startBackgroundJob
  });
  const { listUsCompanyVersions, getUsCompanyVersion, compareUsCompanyVersion } = createUsCompanyVersionReaders({
    store: postgresWikiStore,
    detailService: usCompanyDetailService
  });
  const pipelineDraftView = createUsCompanyPipelineDraftViewService({ store: postgresWikiStore });
  async function handle(req, res, url) {
    if (req.method === "POST" && typeof onBeforeHandle === "function"
      && [isUpdatePath, isSourceSupplementPath, isActionPath, isSearchTestPath, isConfigPath, isDeletePath]
        .some(matches => matches(url.pathname))) {
      await onBeforeHandle();
    }
    if (req.method === "GET") return handleGet(req, res, url);
    if (req.method === "POST") return handlePost(req, res, url);
    return false;
  }
  async function handleGet(req, res, url) {
    if (url.pathname === "/api/us-company/radar/draft") return pipelineDraftView.handle(res, url);
    if (isDetailPath(url.pathname)) {
      logApi(req.method, url.pathname);
      const page = url.searchParams.get("view") === "page";
      const companyId = url.searchParams.get("id") || url.searchParams.get("companyId");
      const result = await usCompanyDetailService.readDetail(companyId, { page });
      const payload = page ? projectUsCompanyDetailForPage(result) : result;
      await json(res, payload, resolveResultHttpStatus(result), {}, req.headers);
      return true;
    }
    if (isPdfPath(url.pathname)) return renderPdfRoute(req, res, url);
    if (isVersionsPath(url.pathname)) {
      logApi(req.method, url.pathname);
      const result = await listUsCompanyVersions(url.searchParams.get("companyId") || url.searchParams.get("entryId"), {
        limit: url.searchParams.get("limit"),
        offset: url.searchParams.get("offset")
      });
      await writeJsonResult({ json, res, result });
      return true;
    }
    if (isVersionPath(url.pathname)) {
      logApi(req.method, url.pathname);
      const result = await getUsCompanyVersion(url.searchParams.get("versionId"));
      await writeJsonResult({ json, res, result });
      return true;
    }
    if (isVersionComparePath(url.pathname)) {
      logApi(req.method, url.pathname);
      const result = await compareUsCompanyVersion(url.searchParams.get("versionId"));
      await writeJsonResult({ json, res, result });
      return true;
    }
    if (isStatusPath(url.pathname)) {
      logApi(req.method, url.pathname);
      const result = await usCompanyRadarAdminService.getStatus({
        ...(url.searchParams.get("view") === "page" ? { pageView: true } : {}),
        activityOnly: url.searchParams.get("scope") === "activity",
        candidateLimit: url.searchParams.get("candidateLimit") || url.searchParams.get("limit"),
        runLimit: url.searchParams.get("runLimit")
      });
      await json(res, result, resolveResultHttpStatus(result), {}, req.headers);
      return true;
    }
    if (isNativeDirectoryPath(url.pathname)) {
      logApi(req.method, url.pathname);
      await writeJsonResult({ json, res, result: await usCompanyDirectoryService.listDirectory(directoryQuery(url)) });
      return true;
    }
    if (isLegacyDirectoryPath(url.pathname)) {
      logApi(req.method, url.pathname);
      await writeJsonResult({ json, res, result: await usCompanyRadarAdminService.getDirectory(directoryQuery(url)) });
      return true;
    }
    return false;
  }
  async function handlePost(req, res, url) {
    if (isUpdatePath(url.pathname)) {
      logApi(req.method, url.pathname);
      const result = await usCompanyUpdateService.update(await readBodyJson(req));
      if (result?.ok && contentRelationService?.enqueueUsCompany) {
        result.contentRelations = await contentRelationService.enqueueUsCompany(result.companyId, {
          actor: "US 公司更新",
          sourceRevision: `company:${result.updatedAt}`
        });
      }
      await writeJsonResult({ json, res, result });
      return true;
    }
    if (isSourceSupplementPath(url.pathname)) {
      logApi(req.method, url.pathname);
      const result = await usCompanySourceSupplementService.supplement(await readBodyJson(req));
      if (result?.ok && result.accepted > 0) {
        result.detail = await usCompanyDetailService.readDetail(result.companyId);
        if (contentRelationService?.enqueueUsCompany) {
          result.contentRelations = await contentRelationService.enqueueUsCompany(result.companyId, {
            actor: "US 公司来源补充",
            sourceRevision: `source-supplement:${result.updatedAt}`
          });
        }
      }
      await writeJsonResult({ json, res, result });
      return true;
    }
    if (isDeletePath(url.pathname)) {
      logApi(req.method, url.pathname);
      const result = await usCompanyRadarAdminService.deleteCompany(await readBodyJson(req));
      if (result?.ok && contentRelationService?.retractUsCompany) {
        result.contentRelations = await contentRelationService.retractUsCompany(result.companyId);
      }
      await writeJsonResult({ json, res, result });
      return true;
    }
    if (isConfigPath(url.pathname)) {
      logApi(req.method, url.pathname);
      const payload = await usCompanyRadarAdminService.saveConfig(await readBodyJson(req));
      if (payload?.ok !== false && typeof onConfigSaved === "function") onConfigSaved(payload.config);
      await writeJsonResult({ json, res, result: payload });
      return true;
    }
    if (isSearchTestPath(url.pathname)) {
      logApi(req.method, url.pathname);
      await writeJsonResult({ json, res, result: await usCompanyRadarAdminService.testSearch(await readBodyJson(req)) });
      return true;
    }
    if (isActionPath(url.pathname)) {
      logApi(req.method, url.pathname);
      await writeJsonResult({ json, res, result: await usCompanyRadarActionService.dispatch(await readBodyJson(req)) });
      return true;
    }
    return false;
  }

  async function renderPdfRoute(req, res, url) {
    logApi(req.method, url.pathname);
    const result = await usCompanyPdfService.renderEntryPdf(url.searchParams.get("id") || url.searchParams.get("companyId"));
    if (!result.ok) {
      res.writeHead(result.status || 500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: false, error: result.error || "PDF 生成失败" }));
      return true;
    }
    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Length": result.buffer.length,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`
    });
    res.end(result.buffer);
    return true;
  }

  return { handle, usCompanyRadarAdminService, usCompanyDetailService, usCompanyDirectoryService };
}

function directoryQuery(url) {
  return {
    page: url.searchParams.get("page"),
    pageSize: url.searchParams.get("pageSize") || url.searchParams.get("limit"),
    q: url.searchParams.get("q"),
    filter: url.searchParams.get("filter"),
    sort: url.searchParams.get("sort"),
    category: url.searchParams.get("category")
  };
}

function createUsCompanyVersionReaders({ store, detailService }) {
  async function listUsCompanyVersions(companyId = "", options = {}) {
    const id = String(companyId || "").trim();
    if (!id) return Result.fail("US company id required", { versions: [], status: 400 });
    if (typeof store?.listUsCompanyVersions === "function") {
      return Result.ok(await store.listUsCompanyVersions(id, options));
    }
    const versions = typeof store?.readUsCompanyVersions === "function"
      ? await store.readUsCompanyVersions(id, options)
      : [];
    return Result.ok({ versions, total: versions.length, limit: Number(options.limit || 20) || 20, offset: Number(options.offset || 0) || 0, hasMore: false });
  }
  async function getUsCompanyVersion(versionId = "") {
    if (!store?.getUsCompanyVersion) return Result.fail("US company version store required", { status: 503 });
    const version = await store.getUsCompanyVersion(versionId);
    return version ? Result.ok({ version }) : Result.fail("Version not found", { status: 404 });
  }
  async function compareUsCompanyVersion(versionId = "") {
    if (!store?.getUsCompanyVersion || !store?.readUsCompanyById) {
      return Result.fail("US company version store required", { status: 503 });
    }
    const version = await store.getUsCompanyVersion(versionId);
    if (!version) return Result.fail("Version not found", { status: 404 });
    const detail = await detailService.readDetail(version.companyId);
    if (!detail?.entry) return Result.fail("US company not found", { status: 404 });
    const diff = summarizeUsCompanyVersionDiff(version.snapshot, buildUsCompanyVersionSnapshot(detail.entry));
    return Result.ok({
      versionId: version.id, entryId: version.companyId, versionNo: version.versionNo,
      diff: { ...diff, previousVersionNo: version.versionNo, comparedTo: "current" }
    });
  }
  return { listUsCompanyVersions, getUsCompanyVersion, compareUsCompanyVersion };
}

function createUsCompanyPdfService({ readState, appendAuditEvent, usCompanyDetailService }) {
  return createEntryPdfService({
    readState,
    appendAuditEvent,
    readEntryPdfBundle: async (companyId) => {
      const detail = await usCompanyDetailService.readDetail(companyId);
      if (!detail?.ok || !detail.entry) return { state: { entries: [], sources: [] }, entry: null };
      const sources = normalizeUsCompanyPdfSources(detail.sources);
      const entry = {
        ...detail.entry,
        id: detail.company?.id || detail.entry.id || companyId,
        sourceIds: Array.isArray(detail.entry.sourceIds) && detail.entry.sourceIds.length
          ? detail.entry.sourceIds
          : sources.map((source) => source.id).filter(Boolean)
      };
      return { state: { entries: [entry], sources }, entry };
    }
  });
}

function isDetailPath(pathname = "") {
  return pathname === "/api/us-company/detail";
}

function isPdfPath(pathname = "") {
  return pathname === "/api/us-company/pdf";
}

function isUpdatePath(pathname = "") {
  return pathname === "/api/us-company/update";
}

function isSourceSupplementPath(pathname = "") {
  return pathname === "/api/us-company/sources/supplement";
}

function isVersionsPath(pathname = "") {
  return pathname === "/api/us-company/versions";
}

function isVersionPath(pathname = "") {
  return pathname === "/api/us-company/version";
}

function isVersionComparePath(pathname = "") {
  return pathname === "/api/us-company/versions/compare";
}

function isStatusPath(pathname = "") {
  return pathname === "/api/us-company/radar/status";
}

function isDirectoryPath(pathname = "") {
  return isLegacyDirectoryPath(pathname) || isNativeDirectoryPath(pathname);
}

function isLegacyDirectoryPath(_pathname = "") {
  return false;
}

function isNativeDirectoryPath(pathname = "") {
  return pathname === "/api/us-company/directory";
}

function isConfigPath(pathname = "") {
  return pathname === "/api/us-company/config";
}

function isDeletePath(pathname = "") {
  return pathname === "/api/us-company/delete";
}

function isActionPath(pathname = "") {
  return pathname === "/api/us-company/radar/action";
}

function isSearchTestPath(pathname = "") {
  return pathname === "/api/us-company/radar/search-test";
}

module.exports = {
  createUsCompanyRoutes,
  createUsCompanyRadarRoutes: createUsCompanyRoutes,
  _test: {
    isDetailPath,
    isPdfPath,
    isSourceSupplementPath,
    isStatusPath,
    isDirectoryPath,
    isLegacyDirectoryPath,
    isNativeDirectoryPath,
    isConfigPath,
    isDeletePath,
    isActionPath,
    isSearchTestPath
  }
};

function normalizeUsCompanyPdfSources(sources = []) {
  return (Array.isArray(sources) ? sources : []).map((source, index) => {
    const url = source.url || source.sourceUrl || source.path || "";
    const text = source.text || source.rawText || source.content || source.excerpt || source.data?.text || "";
    const title = source.title || source.sourceTitle || url || `US 公司来源 ${index + 1}`;
    return {
      ...source,
      id: source.id || source.sourceId || `us_company_source_${index + 1}`,
      title,
      path: source.path || url,
      type: source.type || source.sourceType || "US雷达来源",
      channel: source.channel || "US雷达",
      summary: source.summary || source.excerpt || "",
      publicPages: Array.isArray(source.publicPages) && source.publicPages.length
        ? source.publicPages
        : (url ? [{
          url,
          title,
          rawText: text,
          searchSummary: source.summary || source.excerpt || "",
          searchSnippet: source.searchSnippet || ""
        }] : [])
    };
  });
}
