const { projectCompanyEntryForPage } = require("../shared/entry-page-projection.js");
const { Result } = require("../shared/result.js");
const { createEntryPdfService } = require("../report/entry-pdf-service.js");
const { selectFinalReportBody } = require("../shared/markdown-report-normalization-service.js");
const { createSourceProcessingService } = require("../source-processing/source-processing-service.js");
const { attachEvidenceFieldMappings } = require("../source-processing/source-processing-state.js");
const { PERMISSIONS } = require("../auth/permission-service.js");
const { createRoutePermissionGuard } = require("./route-permission-guard.js");
const { resolveResultHttpStatus, writeJsonResult } = require("../shared/result-http.js");

function createEntryReadRoutes({
  json,
  logApi = () => {},
  readEntryPdfBundle = null,
  entryPresentationJobService = null,
  postgresWikiStore = null,
  readDraftDetail: readDraftDetailPort = null,
  readEntryDetail: readEntryDetailPort = null,
  readLatestQualityDecision: readLatestQualityDecisionPort = null,
  companyEvidenceService = null,
  serveSourceArchiveFile,
  permissionService
} = {}) {
  const entryPdfService = createEntryPdfService({ readEntryPdfBundle });
  const sourceProcessingService = createSourceProcessingService({ repository: postgresWikiStore });
  const permissionGuard = createRoutePermissionGuard({ permissionService, json });
  const routeHandlers = new Map([
    ["GET /api/drafts/detail", handleDraftDetail],
    ["GET /api/entries/detail", handleEntryDetail],
    ["GET /api/source-archive", handleSourceArchive],
    ["GET /api/entries/pdf", handleEntryPdf],
    ["GET /api/entries/markdown", handleEntryMarkdown],
    ["POST /api/entries/pptx/jobs", handlePresentationJob],
    ["GET /api/entries/pptx/status", handlePresentationStatus],
    ["GET /api/entries/pptx", handlePresentationDownload]
  ]);

  async function handle(req, res, url, context = {}) {
    const routeHandler = routeHandlers.get(`${req.method} ${url.pathname}`);
    if (!routeHandler) return false;
    logApi(req.method, url.pathname);
    return routeHandler(req, res, url, context);
  }

  async function handleDraftDetail(_req, res, url, context) {
    if (await permissionGuard.denyUnless(res, context.currentUser || {}, PERMISSIONS.ENTRY_MANAGE)) return true;
    const result = await readDraftDetailPayload(url.searchParams.get("draftId"));
    await writeJsonResult({ json, res, result, failureStatus: 404 });
    return true;
  }

  async function handleEntryDetail(req, res, url) {
    const result = await readEntryDetailPayload(url.searchParams.get("entryId"));
    const compressionHeaders = result.entry?.type === "公司" ? req.headers : undefined;
    const response = result.ok && result.entry?.type === "公司" && url.searchParams.get("view") === "page"
      ? { ...result, entry: projectCompanyEntryForPage(result.entry) }
      : result;
    await json(res, response, resolveResultHttpStatus(result), {}, compressionHeaders);
    return true;
  }

  async function handleSourceArchive(_req, res, url, context) {
    if (await permissionGuard.denyUnless(res, context.currentUser || {}, PERMISSIONS.SOURCE_ARCHIVE_READ)) return true;
    return serveSourceArchiveFile(res, {
        sourceId: url.searchParams.get("sourceId"),
        file: url.searchParams.get("file"),
        download: url.searchParams.get("download") === "1"
      });
  }

  async function handleEntryPdf(_req, res, url) {
    const result = await entryPdfService.renderEntryPdf(url.searchParams.get("entryId"));
    if (!result.ok) return writeDownloadError(res, result, "PDF 生成失败");
    res.writeHead(200, {
      "Content-Type": "application/pdf",
      "Content-Length": result.buffer.length,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`
    });
    res.end(result.buffer);
    return true;
  }

  async function handleEntryMarkdown(_req, res, url) {
    const result = await readEntryMarkdownDownload(url.searchParams.get("entryId"));
    if (!result.ok) return writeDownloadError(res, result, "Markdown 导出失败");
    const buffer = Buffer.from(result.markdown, "utf8");
    res.writeHead(200, {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Length": buffer.length,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`
    });
    res.end(buffer);
    return true;
  }

  async function handlePresentationJob(_req, res, url, context) {
    if (!entryPresentationJobService?.ensurePresentation) {
      await writeJsonResult({ json, res, result: Result.fail("PPT 任务服务不可用", { code: "dependency_unavailable" }) });
      return true;
    }
    const force = url.searchParams.get("force") === "1";
    const result = await entryPresentationJobService.ensurePresentation(url.searchParams.get("entryId"), {
      reason: force ? "api_force_request" : "api_request",
      actor: context.currentUser?.username || "用户",
      force
    });
    await writeJsonResult({ json, res, result, successStatus: result.ready ? 200 : 202 });
    return true;
  }

  async function handlePresentationStatus(_req, res, url) {
    if (!entryPresentationJobService?.readPresentationStatus) {
      await writeJsonResult({ json, res, result: Result.fail("PPT 任务服务不可用", { code: "dependency_unavailable" }) });
      return true;
    }
    const result = await entryPresentationJobService.readPresentationStatus(url.searchParams.get("entryId"));
    await writeJsonResult({ json, res, result });
    return true;
  }

  async function handlePresentationDownload(_req, res, url) {
    if (!entryPresentationJobService?.readPresentationDownload) {
      json(res, Result.fail("PPT 下载服务不可用", { status: 503 }), 503);
      return true;
    }
    const result = await entryPresentationJobService.readPresentationDownload(url.searchParams.get("entryId"));
    if (!result.ok) {
      return writeDownloadError(res, result, "PPT 下载失败", {
        status: result.presentationStatus || "",
        jobId: result.jobId || ""
      });
    }
    const artifact = result.artifact || {};
    const entry = await readEntryDetailPayload(url.searchParams.get("entryId"));
    res.writeHead(200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "Content-Length": result.buffer.length,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(`${safeDownloadFilename(entry.entry?.title || "entry")}.pptx`)}`,
      "X-Enterprise-Wiki-Presentation-Plan": artifact.planningMode || "deterministic",
      "X-Enterprise-Wiki-Presentation-Renderer": artifact.renderer || "pptxgenjs",
      "X-Enterprise-Wiki-Presentation-Revision": artifact.contentRevision || "",
      "X-Enterprise-Wiki-Presentation-Fallback": result.fallback ? "1" : "0"
    });
    res.end(result.buffer);
    return true;
  }

  function writeDownloadError(res, result, fallbackError, extra = {}) {
    res.writeHead(resolveResultHttpStatus(result), { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: false, error: result.error || fallbackError, ...extra }));
    return true;
  }

  async function readDraftDetailPayload(draftId) {
    const id = String(draftId || "").trim();
    if (!id) return Result.fail("draftId required", { status: 400 });
    if (typeof readDraftDetailPort === "function") return readDraftDetailPort({ draftId: id });
    if (!postgresWikiStore?.readDraftById || !postgresWikiStore?.readSourcesByIds) {
      return Result.fail("Draft repository not enabled", { status: 503 });
    }
    const draft = await postgresWikiStore.readDraftById(id);
    if (!draft) return Result.fail("Draft not found", { status: 404 });
    const sources = await postgresWikiStore.readSourcesByIds(draft.sourceIds || []);
    const qualityDecision = await readQualityDecision("draft", id);
    return Result.ok({ draft, sources, qualityDecision });
  }

  async function readEntryDetailPayload(entryId) {
    if (typeof readEntryDetailPort === "function") {
      return readEntryDetailPort({ entryId: String(entryId || "").trim() });
    }
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId required", { status: 400 });
    if (isPostgresEntryStoreEnabled(postgresWikiStore)) {
      const entry = await postgresWikiStore.readEntryById(id);
      if (!entry) return Result.fail("Entry not found", { status: 404 });
      return assembleEntryDetail(id, entry, postgresWikiStore.readSourcesByIds(entry.sourceIds || []));
    }
    if (typeof readEntryPdfBundle === "function") {
      const bundle = await readEntryPdfBundle(id);
      if (!bundle?.entry) return Result.fail("Entry not found", { status: 404 });
      const sourceIds = new Set(bundle.entry.sourceIds || []);
      const sources = Array.isArray(bundle.state?.sources)
        ? bundle.state.sources.filter((source) => !sourceIds.size || sourceIds.has(source.id))
        : [];
      return assembleEntryDetail(id, bundle.entry, sources);
    }
    return Result.fail("Entry repository not enabled", { status: 503 });
  }

  async function assembleEntryDetail(id, entry, sourcesOrPromise) {
    const [sources, sourceProcessing, qualityDecision] = await Promise.all([
      sourcesOrPromise,
      sourceProcessingService.listAttempts({ ownerType: "entry", ownerId: id }),
      readQualityDecision("entry", id)
    ]);
    return Result.ok({
      entry: refreshCompanyNameEvidence(entry, sources),
      sources,
      sourceProcessingAttempts: attachEvidenceFieldMappings(sourceProcessing.attempts, entry.fieldEvidence),
      qualityDecision
    });
  }

  async function readQualityDecision(subjectType, subjectId) {
    const reader = typeof readLatestQualityDecisionPort === "function"
      ? readLatestQualityDecisionPort
      : postgresWikiStore?.readLatestEntryQualityDecision;
    if (typeof reader !== "function") return null;
    return reader({ subjectType, subjectId });
  }

  function refreshCompanyNameEvidence(entry, sources) {
    if (!companyEvidenceService?.refreshCompanyNameFieldEvidence) return entry;
    const fieldEvidence = companyEvidenceService.refreshCompanyNameFieldEvidence(entry, sources);
    return fieldEvidence === entry.fieldEvidence ? entry : { ...entry, fieldEvidence };
  }

  async function readEntryMarkdownDownload(entryId) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entryId required", { status: 400 });
    const bundle = readEntryPdfBundle
      ? await readEntryPdfBundle(id)
      : null;
    const entry = bundle?.entry || (await readEntryDetailPayload(id)).entry;
    if (!entry) return Result.fail("条目不存在", { status: 404 });
    if (entry.renderMode !== "markdown" || !["行业", "速递"].includes(entry.type)) {
      return Result.fail("只有 Markdown 报告支持下载", { status: 400 });
    }
    const markdown = selectFinalReportBody(String(entry.companyIntro || "")).trim();
    if (!markdown) return Result.fail("Markdown 正文不存在", { status: 404 });
    return Result.ok({
      markdown,
      filename: `${safeDownloadFilename(entry.title || "markdown-report")}.md`
    });
  }

  return { handle, readDraftDetailPayload, readEntryDetailPayload, readEntryMarkdownDownload };
}

function isPostgresEntryStoreEnabled(store = null) {
  if (!store?.readEntryById || !store?.readSourcesByIds) return false;
  return typeof store.isEnabled === "function" ? Boolean(store.isEnabled()) : true;
}

function safeDownloadFilename(value) {
  return String(value || "download")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120) || "download";
}

module.exports = {
  createEntryReadRoutes,
  isPostgresEntryStoreEnabled,
  safeDownloadFilename,
  selectFinalResearchReportSegment: selectFinalReportBody
};
