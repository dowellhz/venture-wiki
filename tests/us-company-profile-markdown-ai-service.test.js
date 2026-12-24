const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createProfileMarkdownAiService,
  stripMarkdownFence
} = require("../us-company/profile-markdown-ai-service.js");

function createService({ fetchImpl, events = [], recordUsage = async () => {}, getModelConfig, isAbortError = () => false } = {}) {
  return createProfileMarkdownAiService({
    getModelConfig: getModelConfig || (() => ({
      apiKey: "test-key",
      baseUrl: "https://api.example.com",
      model: "deepseek-v4-pro"
    })),
    appendAuditEvent: async (type, detail) => events.push({ type, detail }),
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} }),
    isAbortError,
    modelRequestUrl: (config) => `${config.baseUrl}/chat/completions`,
    fetchImpl,
    readRuntimeEnv: () => "",
    recordUsage
  });
}

test("US profile markdown AI service polishes markdown and records usage", async () => {
  const events = [];
  const usage = [];
  const requests = [];
  const service = createService({
    events,
    recordUsage: async (_appendAuditEvent, detail) => usage.push(detail),
    fetchImpl: async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return {
        ok: true,
        json: async () => ({
          usage: { total_tokens: 12 },
          choices: [{ message: { content: "```markdown\n# 标题\n正文\n```" } }]
        })
      };
    }
  });

  const result = await service.polishMarkdownEntry({
    type: "行业",
    title: "行业报告",
    markdown: "标题\n正文"
  });

  assert.equal(result, "# 标题\n正文");
  assert.match(requests[0].messages[0].content, /Markdown 编辑器/);
  assert.equal(usage[0].operation, "markdown_polish");
  assert.equal(events[0].type, "model.markdown_polish.success");
});

test("US profile markdown AI service summarizes markdown and strips summary prefix", async () => {
  const events = [];
  const service = createService({
    events,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: "摘要：公司发布新产品。" } }]
      })
    })
  });

  const result = await service.summarizeMarkdownEntry({
    type: "资料",
    title: "产品动态",
    markdown: "公司发布新产品。"
  });

  assert.equal(result, "公司发布新产品。");
  assert.equal(events[0].type, "model.markdown_summary.success");
});

test("US profile markdown AI service audits summary failure and returns empty string", async () => {
  const events = [];
  const service = createService({
    events,
    fetchImpl: async () => ({ ok: false, status: 502 })
  });

  const result = await service.summarizeMarkdownEntry({
    title: "失败资料",
    markdown: "正文"
  });

  assert.equal(result, "");
  const failed = events.find((event) => event.type === "model.markdown_summary.failed");
  assert.ok(failed);
  assert.match(failed.detail.reason, /502/);
});

test("stripMarkdownFence removes markdown fences", () => {
  assert.equal(stripMarkdownFence("```md\n正文\n```"), "正文");
  assert.equal(stripMarkdownFence(" plain "), "plain");
  assert.equal(stripMarkdownFence(), "");
});

test("US profile markdown AI skips empty input and missing credentials", async () => {
  let calls = 0;
  let service = createService({ fetchImpl: async () => { calls += 1; } });
  assert.equal(await service.polishMarkdownEntry({ markdown: " " }), "");
  assert.equal(await service.summarizeMarkdownEntry({ markdown: " " }), "");
  service = createService({
    getModelConfig: () => ({ requiresApiKey: true }), fetchImpl: async () => { calls += 1; }
  });
  assert.equal(await service.polishMarkdownEntry({ markdown: "正文" }), "正文");
  assert.equal(await service.summarizeMarkdownEntry({ markdown: "正文" }), "");
  assert.equal(calls, 0);
});

test("US profile markdown polish rejects HTTP and empty responses", async () => {
  let service = createService({ fetchImpl: async () => ({ ok: false, status: 503 }) });
  await assert.rejects(service.polishMarkdownEntry({ title: "memo", markdown: "正文" }), /503/);
  service = createService({ fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [] }) }) });
  await assert.rejects(service.polishMarkdownEntry({ markdown: "正文" }), /空正文/);
});

test("US profile markdown operations propagate caller aborts", async () => {
  const abort = Object.assign(new Error("stop"), { name: "AbortError" });
  const service = createService({
    fetchImpl: async () => { throw abort; }, isAbortError: (error) => error === abort
  });
  await assert.rejects(service.polishMarkdownEntry({ markdown: "正文" }, { signal: { aborted: true } }), (error) => error === abort);
  await assert.rejects(service.summarizeMarkdownEntry({ markdown: "正文" }, { signal: { aborted: true } }), (error) => error === abort);
});

test("US profile markdown summary audits empty model output", async () => {
  const events = [];
  const service = createService({
    events, fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: {} }] }) })
  });
  assert.equal(await service.summarizeMarkdownEntry({ material: { title: "memo" }, type: "行业", markdown: "正文" }), "");
  const failed = events.find((event) => event.type === "model.markdown_summary.failed");
  assert.ok(failed);
  assert.match(failed.detail.reason, /空摘要/);
});
