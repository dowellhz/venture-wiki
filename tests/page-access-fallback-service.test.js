"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildBlockedPageFallbackQuery,
  createPageAccessFallbackService,
  detectAccessBlock,
  selectAlternativePages
} = require("../crawler/page-access-fallback-service.js");

test("page access fallback uses a DeepSeek alternative after HTTP 403 and caches the result", async () => {
  const fetchCalls = [];
  const searchCalls = [];
  const events = [];
  const service = createPageAccessFallbackService({
    fetchPrimaryPage: async (url) => {
      fetchCalls.push(url);
      if (url === "https://blocked.example.com/paper") {
        return { url, title: "", text: "", error: "HTTP 403" };
      }
      return {
        url,
        title: "Accessible paper",
        text: "This is the accessible canonical paper abstract and publication metadata.",
        rawMarkdown: "# Accessible paper\n\nCanonical paper abstract."
      };
    },
    canSearchAlternatives: () => true,
    searchAlternativePages: async (input) => {
      searchCalls.push(input);
      return [
        { url: "https://blocked.example.com/mirror" },
        { url: "https://scholar.google.com/scholar?q=paper" },
        { url: "https://arxiv.org/abs/2501.12948" }
      ];
    },
    appendAuditEvent: async (type, detail) => events.push({ type, detail }),
    minParsedTextLength: 20
  });

  const first = await service.fetchPublicPage("https://blocked.example.com/paper", {
    subject: "DeepSeek-R1 paper"
  });
  const second = await service.fetchPublicPage("https://blocked.example.com/paper#abstract");

  assert.equal(first.url, "https://arxiv.org/abs/2501.12948");
  assert.equal(first.originalUrl, "https://blocked.example.com/paper");
  assert.equal(first.accessFallback.provider, "deepseek");
  assert.equal(second.accessFallbackCacheHit, true);
  assert.deepEqual(fetchCalls, [
    "https://blocked.example.com/paper",
    "https://arxiv.org/abs/2501.12948"
  ]);
  assert.equal(searchCalls.length, 1);
  assert.equal(events.at(-1).type, "company.fetch.web_search_fallback_success");
});

test("page access fallback rejects Google unusual-traffic content when no alternative is usable", async () => {
  const events = [];
  const service = createPageAccessFallbackService({
    fetchPrimaryPage: async (url) => ({
      url,
      title: url,
      text: "我们的系统检测到您的计算机网络中存在异常流量。请完成人机验证和验证码。",
      rawMarkdown: "[为什么会这样？](https://www.google.com/sorry/index)"
    }),
    canSearchAlternatives: () => true,
    searchAlternativePages: async () => [],
    appendAuditEvent: async (type, detail) => events.push({ type, detail }),
    minParsedTextLength: 20
  });

  const result = await service.fetchPublicPage("https://scholar.google.com/scholar?q=paper");

  assert.equal(result.accessBlocked, true);
  assert.equal(result.text, "");
  assert.equal(result.rawMarkdown, "");
  assert.equal(result.error, "Google unusual traffic challenge");
  assert.equal(events.at(-1).type, "company.fetch.web_search_fallback_failure");
});

test("page access fallback does not invoke search when DeepSeek WebSearch is unavailable", async () => {
  let searchCalls = 0;
  const events = [];
  const service = createPageAccessFallbackService({
    fetchPrimaryPage: async (url) => ({ url, error: "HTTP 403", text: "" }),
    canSearchAlternatives: () => false,
    searchAlternativePages: async () => {
      searchCalls += 1;
      return [];
    },
    appendAuditEvent: async (type, detail) => events.push({ type, detail }),
    minParsedTextLength: 20
  });

  const result = await service.fetchPublicPage("https://blocked.example.com/article");

  assert.equal(result.accessBlocked, true);
  assert.equal(searchCalls, 0);
  assert.equal(events.at(-1).type, "company.fetch.web_search_fallback_skipped");
});

test("access block helpers build focused queries and exclude same-host or Google results", () => {
  const query = buildBlockedPageFallbackQuery({
    url: "https://scholar.google.com/scholar?q=DeepSeek-R1&cluster=123",
    page: { title: "DeepSeek-R1 paper" },
    context: { subject: "DeepSeek-R1" }
  });
  const pages = selectAlternativePages([
    { url: "https://scholar.google.com/scholar?cluster=456" },
    { url: "https://www.google.com/sorry/index" },
    { url: "https://arxiv.org/abs/2501.12948" }
  ], "https://scholar.google.com/scholar?q=DeepSeek-R1", 3);

  assert.match(query, /DeepSeek-R1 paper/);
  assert.match(query, /q=DeepSeek-R1/);
  assert.deepEqual(pages.map((page) => page.url), ["https://arxiv.org/abs/2501.12948"]);
  assert.equal(detectAccessBlock({ error: "HTTP 403" }), "HTTP 403");
  assert.equal(detectAccessBlock({ text: "ordinary article content" }), "");
});
