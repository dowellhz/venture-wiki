"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildGenericDeepSeekPayload,
  createDeepSeekWebSearchProvider
} = require("../crawler/deepseek-web-search-provider.js");

test("DeepSeek generic person search prioritizes the person over company context", () => {
  const payload = buildGenericDeepSeekPayload({
    model: "deepseek-v4-flash"
  }, "Siheng Chen", {
    query: "Siheng Chen Google Scholar",
    personName: "陈思衡"
  }, "无尽前沿");
  const prompt = payload.messages[0].content;

  assert.match(prompt, /检索主体：Siheng Chen/);
  assert.match(prompt, /研究上下文：无尽前沿/);
  assert.match(prompt, /上下文.*不得排除人物官方主页/);
});

test("both web search paths reserve before Anthropic transport and settle unknown usage conservatively", async () => {
  for (const generic of [false, true]) {
    const order = [];
    const provider = createDeepSeekWebSearchProvider({
      appendAuditEvent: async () => {}, defaultSearchTimeoutMs: 1000, resultLimit: 3,
      signalWithTimeout: signal => ({ signal, clear() {} }), throwIfAborted: () => {},
      webSearchApiKey: () => "test-secret", searchHintMatchesCompany: () => true,
      fetchImpl: async (url, request) => {
        order.push("fetch");
        assert.equal(url, "https://model.example/messages");
        assert.equal(request.headers["x-api-key"], "test-secret");
        assert.equal(request.headers.Authorization, undefined);
        const body = JSON.parse(request.body);
        assert.equal(body.max_tokens, 400);
        assert.equal(body.tools[0].name, "web_search");
        return { ok: true, json: async () => ({ content: [{ type: "text", text: '[{"url":"https://source.example","title":"source"}]' }],
          usage: { input_tokens: 10, output_tokens: 5 } }) };
      }
    });
    let saved;
    const context = { searchCheckpoint: { run: async (input, action) => {
      assert.equal(JSON.stringify(input).includes("test-secret"), false);
      saved ??= await action();
      return structuredClone(saved);
    } }, modelCallOutputTokenLimit: 400, modelCallBudget: {
      reserve: async input => { order.push("reserve"); assert.ok(input.maxTokens > 400); return { ok: true, reservationId: "r" }; },
      settle: async input => { order.push("settle"); assert.equal(input.actualTokens, null); return { ok: true }; }
    } };
    const method = generic ? provider.fetchWebSearchGenericQueries : provider.fetchWebSearchQueries;
    const results = await method({ baseUrl: "https://model.example/messages" }, "company", [{ key: "query", query: "company" }], context);
    assert.equal(results[0].status, "fulfilled");
    assert.equal(results[0].value.pages.length, 1);
    assert.deepEqual(order, ["reserve", "fetch", "settle"]);
    const restored = await method({ baseUrl: "https://model.example/messages" }, "company", [{ key: "query", query: "company" }], context);
    assert.equal(restored[0].status, "fulfilled");
    assert.deepEqual(restored[0].value.pages.map(page => page.url), results[0].value.pages.map(page => page.url));
    assert.deepEqual(order, ["reserve", "fetch", "settle"], "restored search does not dispatch or charge again");
  }
});

test("web search budget rejection never starts HTTP and transport failures remain uncertain", async () => {
  for (const denied of [true, false]) {
    let fetched = 0;
    const settlements = [];
    const provider = createDeepSeekWebSearchProvider({
      appendAuditEvent: async () => {}, defaultSearchTimeoutMs: 1000,
      signalWithTimeout: signal => ({ signal, clear() {} }), throwIfAborted: () => {}, webSearchApiKey: () => "key",
      fetchImpl: async () => { fetched++; throw new Error("network unavailable"); }
    });
    const result = await provider.fetchWebSearchQueries({}, "company", [{ key: "q", query: "company" }], {
      modelCallBudget: { reserve: async () => denied ? { ok: false, code: "MODEL_BUDGET_EXHAUSTED" } : { ok: true, reservationId: "r" },
        settle: async input => { settlements.push(input); return { ok: true }; } }
    });
    assert.equal(result[0].status, "rejected");
    assert.equal(fetched, denied ? 0 : 1);
    assert.deepEqual(settlements, denied ? [] : [{ reservationId: "r", status: "uncertain" }]);
  }
});
