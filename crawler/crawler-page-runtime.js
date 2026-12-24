"use strict";

const path = require("node:path");
const { createCrawl4AIBrowserClient } = require("./crawl4ai-browser-client.js");
const { createPlaywrightPageRenderer } = require("./playwright-page-renderer.js");
const { createPageContentAiAuditService } = require("./page-content-ai-audit-service.js");
const { createPageContentQualityService } = require("./page-content-quality-service.js");
const { createWebPageCacheService } = require("./web-page-cache-service.js");
const { createWebContentExtractor } = require("./web-content-extractor.js");

function createCrawlerPageRuntime({
  rootDir,
  pythonPath,
  crawl4aiPythonPath,
  playwrightBrowserType = null,
  cleanPublicPageText,
  minParsedTextLength,
  webPageCorpusStore = null,
  structuredJsonModelService = null,
  appendAuditEvent = async () => {},
  cacheTtlMs = 24 * 60 * 60 * 1000,
  cacheMaxEntries = 200,
  logger = null
} = {}) {
  const browserClient = createCrawl4AIBrowserClient({
    pythonPath: crawl4aiPythonPath,
    scriptPath: path.join(rootDir, "scripts/crawl4ai-browser-service.py"),
    logger
  });
  const playwrightPageRenderer = createPlaywrightPageRenderer({
    browserType: playwrightBrowserType,
    logger
  });
  const webContentExtractor = createWebContentExtractor({
    pythonPath,
    crawl4aiPythonPath,
    crawl4aiScript: path.join(rootDir, "scripts/extract-web-content-crawl4ai.py"),
    crawl4aiBrowserClient: browserClient,
    playwrightPageRenderer,
    trafilaturaScript: path.join(rootDir, "scripts/extract-web-content.py"),
    cleanPublicPageText,
    minParsedTextLength
  });
  const pageContentQualityService = createPageContentQualityService({
    minTextLength: minParsedTextLength
  });
  const pageContentAiAuditService = createPageContentAiAuditService({
    structuredJsonModelService,
    appendAuditEvent
  });
  const webPageCacheService = createWebPageCacheService({
    corpusStore: webPageCorpusStore,
    ttlMs: cacheTtlMs,
    memoryMaxEntries: cacheMaxEntries
  });
  return {
    browserClient,
    playwrightPageRenderer,
    pageContentAiAuditService,
    pageContentQualityService,
    webContentExtractor,
    webPageCacheService
  };
}

module.exports = { createCrawlerPageRuntime };
