"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createWebPageCacheService
} = require("../crawler/web-page-cache-service.js");

test("web page cache persists full text and reuses canonical URL across tasks", async () => {
  const rows = new Map();
  const corpusStore = {
    readPageByUrl: async (url) => rows.get(url) || null,
    upsertPage: async (page) => rows.set(page.canonicalUrl, page),
    searchPages: async () => Array.from(rows.values())
  };
  const cache = createWebPageCacheService({ corpusStore, ttlMs: 60000 });
  const fullText = `开头事实\n${"中间材料。".repeat(5000)}\n末尾关键事实：Series C 融资。`;
  let loads = 0;
  const first = await cache.run("https://Example.com/a?utm_source=x#top", async () => {
    loads += 1;
    return {
      url: "https://example.com/a",
      title: "完整材料",
      text: fullText,
      rawMarkdown: fullText,
      quality: { verdict: "good", score: 100, signals: [] },
      aiAudit: { available: true, valid: true }
    };
  });
  const second = await cache.run("https://example.com/a", async () => {
    loads += 1;
    return {};
  });
  assert.equal(loads, 1);
  assert.equal(first.text.endsWith("末尾关键事实：Series C 融资。"), true);
  assert.equal(second.text.length, fullText.length);
  assert.equal(second.cache.layer, "memory");
  assert.equal(rows.size, 1);
});

test("web page cache deduplicates concurrent URL fetches", async () => {
  const cache = createWebPageCacheService();
  let loads = 0;
  let release;
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  const loader = async () => {
    loads += 1;
    await wait;
    return {
      url: "https://example.com/concurrent",
      text: "substantive content",
      quality: { verdict: "good" },
      aiAudit: { valid: true }
    };
  };
  const first = cache.run("https://example.com/concurrent", loader);
  const second = cache.run("https://example.com/concurrent#fragment", loader);
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(loads, 1);
  assert.equal(a.text, b.text);
});

test("web page cache does not persist AI-invalid pages", async () => {
  let writes = 0;
  const cache = createWebPageCacheService({
    corpusStore: {
      readPageByUrl: async () => null,
      upsertPage: async () => {
        writes += 1;
      }
    }
  });
  await cache.run("https://example.com/captcha", async () => ({
    url: "https://example.com/captcha",
    text: "captcha wall",
    quality: { verdict: "bad" },
    aiAudit: { valid: false }
  }), { allowStaleOnFailure: false });
  assert.equal(writes, 0);
});
