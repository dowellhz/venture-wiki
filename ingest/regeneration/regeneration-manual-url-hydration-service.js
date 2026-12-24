"use strict";

function createEntryManualUrlHydrationService({
  crawlerService = null,
  minParsedTextLength,
  now,
  firstSourceUrl,
  summarizeSourceText,
  selectUsableSourceText = defaultSelectUsableSourceText,
  appendAuditEvent = async () => {},
  sourceProcessingService = null
} = {}) {
  async function hydrateManualUrlSources(sources, entry, context = {}) {
    const pendingUrlSources = (sources || []).filter((source) => {
      if (!source || source.channel !== "人工添加 URL") return false;
      const text = selectUsableSourceText(source);
      const pageText = (source.publicPages || []).map((page) => String(page.rawText || "").trim()).find((value) => value.length >= minParsedTextLength);
      return !text && !pageText && firstSourceUrl(source);
    });
    if (!pendingUrlSources.length) return;
    if (!crawlerService?.fetchPublicPage) {
      await appendAuditEvent?.("entry.regenerate.url_hydrate.skipped", {
        actor: "URL读取",
        entryId: entry.id,
        title: entry.title,
        reason: "crawlerService unavailable",
        urls: pendingUrlSources.map(firstSourceUrl).filter(Boolean)
      });
      return;
    }
    for (const [index, source] of pendingUrlSources.entries()) {
      await hydrateOneUrl(source, entry, context, index, pendingUrlSources.length);
    }
  }

  async function hydrateOneUrl(source, entry, context, index, total) {
    const url = firstSourceUrl(source);
    context.reportProgress?.({
      stage: "url-fetch",
      stageIndex: 1,
      message: `正在读取新增 URL ${index + 1}/${total}：${url}`
    });
    try {
      const fetched = await crawlerService.fetchPublicPage(url, context);
      const text = String(fetched?.text || fetched?.rawMarkdown || "").trim();
      if (!text) throw new Error("未读取到网页正文");
      applyFetchedPage(source, fetched, text, url);
      await recordUrlAttempt(entry, source, url, {
        status: "accepted",
        fetchStatus: "fetched",
        evaluationStatus: "supporting",
        adoptionStatus: "adopted",
        lineage: {
          originalUrl: source.publicPages[0]?.originalUrl || url,
          translatedFrom: source.publicPages[0]?.translatedFrom || "",
          language: source.publicPages[0]?.language || ""
        }
      });
      await appendAuditEvent?.("entry.regenerate.url_hydrate.success", {
        actor: "URL读取",
        entryId: entry.id,
        title: entry.title,
        sourceId: source.id,
        url,
        textLength: text.length,
        engine: fetched.extractionEngine || ""
      });
    } catch (error) {
      source.verified = `URL 读取失败：${error.message}`;
      await recordUrlAttempt(entry, source, url, {
        status: "failed",
        fetchStatus: "failed",
        error: error.message
      });
      await appendAuditEvent?.("entry.regenerate.url_hydrate.failure", {
        actor: "URL读取",
        entryId: entry.id,
        title: entry.title,
        sourceId: source.id,
        url,
        reason: error.message
      });
    }
  }

  function applyFetchedPage(source, fetched, text, url) {
    source.title = fetched.title || source.title;
    source.parsedText = text;
    source.extractedMarkdown = String(fetched.rawMarkdown || text).trim();
    source.summary = summarizeSourceText(text);
    source.publicPages = [{
      ...(source.publicPages?.[0] || {}),
      url: fetched.url || url,
      title: fetched.title || source.title,
      rawText: text,
      rawMarkdown: String(fetched.rawMarkdown || text).trim(),
      extractionEngine: fetched.extractionEngine || "html-to-text",
      extractionQuality: fetched.extractionQuality || 0,
      crawledAt: now()
    }];
    source.verified = "后台已读取 URL，待重新生成更新";
  }

  async function recordUrlAttempt(entry, source, url, attempt = {}) {
    if (!sourceProcessingService?.recordAttempts) return;
    await sourceProcessingService.recordAttempts(
      { ownerType: "entry", ownerId: entry.id },
      [{ ...attempt, sourceId: source.id, url }]
    );
  }

  return { hydrateManualUrlSources };
}

function defaultSelectUsableSourceText(source = {}) {
  return String(
    source.parsedText
    || source.extractedMarkdown
    || source.uploadedFile?.markdown
    || source.uploadedFile?.text
    || ""
  ).trim();
}

module.exports = { createEntryManualUrlHydrationService };
