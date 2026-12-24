const test = require("node:test");
const assert = require("node:assert/strict");
const { createBochaProvider, normalizeBochaPayload } = require("../crawler/providers/bocha-provider.js");

test("Bocha provider sends bearer token and normalizes web page results", async () => {
  const requests = [];
  const provider = createBochaProvider({
    apiKey: "test-bocha-key",
    baseUrl: "https://api.bochaai.com/v1/web-search",
    defaultSearchTimeoutMs: 1000,
    resultLimit: 3,
    throwIfAborted: () => {},
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          code: 200,
          data: {
            webPages: {
              value: [{
                name: "测试公司完成 A 轮融资",
                url: "https://example.com/news",
                snippet: "测试公司近日完成 A 轮融资。",
                siteName: "Example"
              }]
            }
          }
        })
      };
    }
  });

  const result = await provider.search("测试公司 融资");

  assert.equal(requests[0].url, "https://api.bochaai.com/v1/web-search");
  assert.equal(requests[0].options.method, "POST");
  assert.equal(requests[0].options.headers.Authorization, "Bearer test-bocha-key");
  assert.deepEqual(JSON.parse(requests[0].options.body), {
    query: "测试公司 融资",
    count: 3,
    freshness: "noLimit",
    summary: true
  });
  assert.equal(result.pages.length, 1);
  assert.equal(result.pages[0].url, "https://example.com/news");
  assert.equal(result.pages[0].title, "测试公司完成 A 轮融资");
  assert.match(result.pages[0].searchSnippet, /A 轮融资/);
});

test("normalizeBochaPayload accepts alternative result arrays", () => {
  const result = normalizeBochaPayload({
    data: {
      results: [{
        title: "替代结构",
        link: "https://example.com/alt",
        summary: "摘要"
      }]
    }
  });

  assert.equal(result.urls[0], "https://example.com/alt");
  assert.equal(result.pages[0].title, "替代结构");
  assert.match(result.text, /摘要/);
});
