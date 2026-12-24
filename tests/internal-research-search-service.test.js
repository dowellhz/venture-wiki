"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createInternalResearchSearchService, createInternalWikiUrlMatcher } = require("../qa/internal-research-search-service.js");

test("internal research search defaults to two active tasks with bounded queue", () => {
  const service = createInternalResearchSearchService({
    crawlerService: { fetchConfiguredSearchInfo: async () => ({ pages: [], urls: [] }) }
  });

  assert.deepEqual(service.getStatus(), {
    active: 0,
    queued: 0,
    maxActive: 2,
    maxQueued: 6
  });
});

test("internal research search excludes configured wiki hosts from sources", async () => {
  const urls = ["https://sub.wiki.example/article", "http://192.0.2.10/article", "https://otherwiki.example/article"];
  const service = createInternalResearchSearchService({
    isInternalUrl: createInternalWikiUrlMatcher({ publicHostname: "wiki.example", additionalHosts: "192.0.2.10" }),
    crawlerService: {
      fetchConfiguredSearchInfo: async () => ({ urls, pages: urls.map((url) => ({ url, title: "Research article" })) })
    }
  });

  const result = await service.search({ query: "research" });
  assert.deepEqual(result.urls, urls.slice(2));
  assert.deepEqual(result.pages.map((page) => page.url), urls.slice(2));
});

test("internal research search bounds the complete crawler task", async () => {
  let receivedSignal = null;
  let receivedContext = null;
  const service = createInternalResearchSearchService({
    taskTimeoutMs: 5,
    crawlerService: {
      fetchConfiguredSearchInfo: async (_subject, _queries, context) => {
        receivedContext = context;
        receivedSignal = context.signal;
        await new Promise((_resolve, reject) => {
          context.signal.addEventListener("abort", () => {
            const error = new Error("aborted");
            error.name = "AbortError";
            reject(error);
          }, { once: true });
        });
      }
    }
  });

  const result = await service.search({ subject: "MIRAGE", queries: ["MIRAGE benchmark"] });

  assert.equal(receivedSignal.aborted, true);
  assert.equal(receivedContext.maxConcurrentQueries, 2);
  assert.equal(receivedContext.queryLimit, 1);
  assert.equal(result.ok, false);
  assert.equal(result.httpStatus, 504);
  assert.match(result.error, /超时/);
});
