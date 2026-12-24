"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createCrawlerService } = require("../crawler/crawler-service.js");
const {
  createPageContentQualityService
} = require("../crawler/page-content-quality-service.js");

function createService({ extractor, auditor, minParsedTextLength = 20 } = {}) {
  return createCrawlerService({
    companySearchIntents: [],
    minParsedTextLength,
    defaultSearchTimeoutMs: 1000,
    noEvidenceText: "无证据",
    cleanPublicPageText: (text) => String(text || "").trim(),
    webContentExtractor: extractor,
    pageContentQualityService: createPageContentQualityService({
      minTextLength: minParsedTextLength
    }),
    pageContentAiAuditService: auditor,
    appendAuditEvent: async () => {},
    getCrawlerConfig: () => ({ enabled: "0" }),
    resolvePublicHostname: async () => ["8.8.8.8"],
    throwIfAborted: () => {},
    isAbortError: (error) => error?.name === "AbortError",
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} })
  });
}

test("public page retrieval stays static-first for substantive HTML", async () => {
  const originalFetch = global.fetch;
  let browserCalls = 0;
  const text = "Acme provides enterprise AI workflow software.".repeat(20);
  global.fetch = async () => ({
    ok: true,
    status: 200,
    url: "https://example.com/acme",
    text: async () => `<html><article>${text}</article></html>`
  });
  try {
    const service = createService({
      extractor: {
        extract: async () => ({ ok: true, engine: "readability", text, markdown: text }),
        extractUrl: async () => {
          browserCalls += 1;
          return { ok: true, text: "browser", markdown: "browser" };
        }
      },
      auditor: { auditPage: async () => ({ available: true, valid: true, confidence: 1 }) }
    });
    const page = await service.fetchPublicPage("https://example.com/acme");
    assert.equal(page.extractionEngine, "readability");
    assert.equal(browserCalls, 0);
  } finally {
    global.fetch = originalFetch;
  }
});

test("public page retrieval upgrades an SPA shell to shared browser rendering", async () => {
  const originalFetch = global.fetch;
  let browserCalls = 0;
  const renderedText = "Rendered company profile with products, founders and financing.".repeat(20);
  global.fetch = async () => ({
    ok: true,
    status: 200,
    url: "https://example.com/spa",
    text: async () => '<html><body><div id="root"></div></body></html>'
  });
  try {
    const service = createService({
      extractor: {
        extract: async () => ({ ok: false, engine: "readability", text: "", markdown: "" }),
        extractUrl: async () => {
          browserCalls += 1;
          return {
            ok: true,
            engine: "crawl4ai",
            statusCode: 200,
            text: renderedText,
            markdown: renderedText
          };
        }
      },
      auditor: { auditPage: async () => ({ available: true, valid: true, confidence: 1 }) }
    });
    const page = await service.fetchPublicPage("https://example.com/spa");
    assert.equal(browserCalls, 1);
    assert.equal(page.extractionEngine, "crawl4ai");
    assert.match(page.text, /Rendered company profile/);
  } finally {
    global.fetch = originalFetch;
  }
});

test("AI-invalid static content triggers browser repair and full text is not truncated", async () => {
  const originalFetch = global.fetch;
  const staticText = "This is a long but fake verification page.".repeat(20);
  const renderedText = `${"Company evidence paragraph.\n".repeat(1000)}TAIL_FINANCING_FACT`;
  let audits = 0;
  global.fetch = async () => ({
    ok: true,
    status: 200,
    url: "https://example.com/report",
    text: async () => `<html><article>${staticText}</article></html>`
  });
  try {
    const service = createService({
      extractor: {
        extract: async () => ({
          ok: true,
          engine: "trafilatura",
          text: staticText,
          markdown: staticText
        }),
        extractUrl: async () => ({
          ok: true,
          engine: "crawl4ai",
          statusCode: 200,
          text: renderedText,
          markdown: renderedText
        })
      },
      auditor: {
        auditPage: async () => {
          audits += 1;
          return audits === 1
            ? { available: true, valid: false, confidence: 0.99, reason: "验证墙" }
            : { available: true, valid: true, confidence: 0.99, reason: "正文有效" };
        }
      }
    });
    const page = await service.fetchPublicPage("https://example.com/report");
    assert.equal(audits, 2);
    assert.equal(page.text.length > 12000, true);
    assert.equal(page.text.endsWith("TAIL_FINANCING_FACT"), true);
  } finally {
    global.fetch = originalFetch;
  }
});
