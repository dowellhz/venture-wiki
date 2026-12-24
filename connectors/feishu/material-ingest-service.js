const { Result } = require("../../shared/result.js");
const { createFeishuFileDownloadService } = require("./file-download-service.js");
const {
  cleanCompanyName,
  extractCompanyName,
  extractCompanyQueryCommand,
  extractUrls,
  formatFetchedPageForMaterial,
  stripFeishuCommandText,
  stripUrls
} = require("./text-utils.js");
const { findCompanyMentionRecord } = require("./company-records.js");

function createFeishuMaterialIngestService({
  audit,
  crawlerService = null,
  fetchImpl,
  ingestService,
  notifyIngestCompletion,
  readConnectorState,
  startBackgroundJob,
  wikiRepositoryV2 = null,
  getConfig
}) {
  const { downloadFeishuFile } = createFeishuFileDownloadService({ fetchImpl });
  async function acceptIngest({ event, parsed, transport }) {
    const jobId = `job_feishu_${event.messageId.replace(/[^A-Za-z0-9_-]/g, "_")}`;
    const accepted = startBackgroundJob(jobId, async (context) => {
      let result;
      try {
        result = await ingestService.ingestMaterials(parsed.payload, context);
      } catch (error) {
        result = { ok: false, error: error?.message || String(error) };
        await audit.record("connector.feishu.ingest.failed", {
          actor: parsed.payload.uploader,
          companyName: parsed.payload.companyName,
          messageId: event.messageId,
          jobId,
          transport,
          error: result.error
        });
      }
      await notifyIngestCompletion({ event, config: getConfig(event), transport, result, companyName: parsed.payload.companyName, jobId });
      return result;
    });
    await audit.record("connector.feishu.ingest", {
      actor: parsed.payload.uploader,
      companyName: parsed.payload.companyName,
      messageId: event.messageId,
      jobId,
      materials: parsed.payload.materials.length,
      files: parsed.files.length,
      urls: parsed.urls.length,
      transport
    });
    return {
      ok: true,
      accepted: true,
      jobId: accepted.jobId,
      duplicate: Boolean(accepted.duplicate),
      companyName: parsed.payload.companyName,
      materials: parsed.payload.materials.length
    };
  }

  async function buildIngestPayloadFromEvent(event, config, options = {}) {
    const urls = extractUrls(event.text);
    const cleanText = stripUrls(stripFeishuCommandText(event.text));
    const hasIncomingMaterial = Boolean(cleanText || urls.length || event.files?.length);
    const fetchedPages = await fetchIncomingUrls(urls);
    if (urls.length && !fetchedPages.length && !cleanText && !event.files?.length) {
      return {
        ok: false,
        needsCompanySelection: false,
        error: "已收到链接，但没有抓取到可用正文。请确认链接权限，或把正文/文件直接发给我后再入库"
      };
    }
    const materialTextForCompanyMatch = [
      cleanText,
      ...fetchedPages.map((page) => [page.title, page.text, page.rawMarkdown].filter(Boolean).join("\n"))
    ].filter(Boolean).join("\n\n");
    const files = await resolveIncomingFiles({ event, config, options });
    const explicitCompanyName = (options.confirmed && options.companyName) || extractCompanyName(event.text) || extractCompanyQueryCommand(event);
    const aiSuggestedCompanyName = !options.confirmed ? String(options.aiSuggestedCompanyName || "").trim() : "";
    const resolvedCompanyName = explicitCompanyName || aiSuggestedCompanyName || await resolveCompanyNameForIngest(event, config, materialTextForCompanyMatch);
    const companyName = cleanCompanyName(resolvedCompanyName || "");
    if (hasIncomingMaterial && companyName && !options.confirmed && !explicitCompanyName) {
      return {
        ok: false,
        needsCompanyConfirmation: true,
        suggestedCompanyName: companyName,
        downloadedFiles: files,
        error: `已识别资料可能属于「${companyName}」，请确认是否更新到这个公司`
      };
    }
    if (!companyName) {
      return {
        ok: false,
        needsCompanySelection: hasIncomingMaterial,
        downloadedFiles: files,
        error: hasIncomingMaterial
          ? "已收到资料，但还不能确定要更新到哪个公司"
          : "未识别公司名称，请在消息中写“公司：公司名”或“#公司 公司名”"
      };
    }

    const materials = [];
    if (cleanText || urls.length) {
      const fetchedText = fetchedPages.map((page, index) => formatFetchedPageForMaterial(page, index)).filter(Boolean).join("\n\n");
      materials.push({
        title: `${companyName} 飞书消息`,
        text: [cleanText, fetchedText].filter(Boolean).join("\n\n"),
        path: urls.length ? urls.join(" ; ") : `feishu-message://${event.messageId}`,
        version: `feishu-message:${event.messageId}`,
        companyName,
        channel: "飞书",
        sourceType: "飞书上传",
        publicPages: fetchedPages
      });
    }
    materials.push(...files.map((file) => ({
      title: file.filename,
      text: "",
      dataBase64: file.dataBase64,
      mime: file.mime,
      size: file.size,
      path: `feishu-file://${event.messageId}/${file.fileKey}`,
      version: `feishu-file:${event.messageId}:${file.fileKey}`,
      companyName,
      channel: "飞书",
      sourceType: "上传文件",
      sourceChannel: "飞书"
    })));

    if (!materials.length) return Result.fail(event.files.length ? "飞书文件未能下载，请配置 FEISHU_APP_ID/FEISHU_APP_SECRET" : "消息没有可入库的正文、链接或文件");
    return {
      ok: true,
      payload: {
        companyName,
        uploader: event.senderName || event.senderId || "飞书",
        channel: "飞书",
        sourceType: "飞书上传",
        materials
      },
      files,
      urls
    };
  }

  async function resolveIncomingFiles({ event, config, options = {} }) {
    if (Array.isArray(options.downloadedFiles)) return options.downloadedFiles;
    if (Array.isArray(event.cachedFiles)) return event.cachedFiles;
    const files = [];
    for (const file of event.files || []) {
      const downloaded = await downloadFeishuFile({ event, file, config });
      if (downloaded) files.push(downloaded);
      else {
        await audit.record("connector.feishu.file_download.failed", {
          actor: event.senderName || event.senderId || "飞书",
          messageId: event.messageId,
          fileKey: file.fileKey || "",
          filename: file.filename || "",
          reason: config.canDownloadFiles ? "download returned empty" : "missing FEISHU_APP_ID/FEISHU_APP_SECRET"
        });
      }
    }
    event.cachedFiles = files;
    return files;
  }

  async function fetchIncomingUrls(urls) {
    if (!urls.length) return [];
    const pages = [];
    for (const url of urls.slice(0, 5)) {
      try {
        const page = crawlerService?.fetchPublicPage
          ? await crawlerService.fetchPublicPage(url)
          : { url, title: url, text: "" };
        if (String(page?.text || page?.rawMarkdown || "").trim().length >= 40) {
          pages.push({
            url: page.url || url,
            title: page.title || url,
            text: String(page.text || "").trim(),
            rawMarkdown: String(page.rawMarkdown || page.text || "").trim(),
            extractionEngine: page.extractionEngine || "",
            extractionQuality: page.extractionQuality || 0,
            extractionCandidates: page.extractionCandidates || []
          });
        }
      } catch (error) {
        await audit.record("connector.feishu.url_fetch.failed", {
          actor: "飞书",
          url,
          reason: error?.message || String(error || "unknown")
        });
      }
    }
    return pages;
  }

  async function resolveCompanyNameForIngest(event, config, materialText = "") {
    const searchableText = [
      materialText,
      ...(event.files || []).map((file) => file.filename)
    ].filter(Boolean).join("\n");
    if (wikiRepositoryV2?.entries?.searchText && searchableText.trim()) {
      const matches = await wikiRepositoryV2.entries.searchText(searchableText.slice(0, 200), { limit: 5 }).catch(() => []);
      const mentionedRecord = findCompanyMentionRecord({ entries: matches || [], drafts: [] }, searchableText, { entriesOnly: true });
      if (mentionedRecord?.item?.title) return mentionedRecord.item.title;
    }
    if (readConnectorState && searchableText.trim()) {
      const state = await readConnectorState("feishu.ingest.resolve_company", { hasMaterialText: Boolean(materialText) });
      const mentionedRecord = findCompanyMentionRecord(state, searchableText);
      if (mentionedRecord?.item?.title) return mentionedRecord.item.title;
    }
    return config.defaultCompanyName || "";
  }

  return {
    acceptIngest,
    buildIngestPayloadFromEvent,
    downloadFeishuFile
  };
}

module.exports = { createFeishuMaterialIngestService };
