/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const testEnv = {};
const readRuntimeEnv = name => testEnv[name];

const test = require("node:test");

const assert = require("node:assert/strict");

const {
  createOpenDeepResearchClient,
  extractFinalReport,
  extractSources,
  inspectResearchExecution,
  buildModelRunConfig,
  mergeRunConfig,
  toOpenDeepResearchModelName,
  sanitizeErrorMessage
} = require("../ai/open-deep-research-client.js");

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload)
  };
}

test("extractFinalReport prefers complete final report over partial intermediate report", () => {
  const partial = [
    "# 摘要",
    "这是一份中间报告。",
    "# 行业定义",
    "行业定义内容。",
    "# 行业规模",
    "行业规模内容。",
    "1. 对"
  ].join("\n\n");
  const final = [
    "# 摘要",
    "这是一份完整行业研究报告，包含市场趋势、风险因素和参考来源。",
    "# 行业定义",
    "行业定义内容。",
    "# 行业规模",
    "行业规模内容。",
    "# 参考来源",
    "[1] https://example.com/report。"
  ].join("\n\n");
  assert.equal(extractFinalReport({
    report: partial,
    values: { final_report: final }
  }), final);
});

test("open deep research client creates thread and waits for final report", async () => {
  const requests = [];
  const audits = [];
  const report = "# 摘要\n\n行业研究报告包含行业规模、市场趋势、风险因素和参考来源。\n\n".repeat(4);
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    fetchImpl: async (url, options) => {
      requests.push({ url, body: options.body ? JSON.parse(options.body) : null });
      if (String(url).endsWith("/threads")) {
        return jsonResponse({ thread_id: "thread_1" });
      }
      return jsonResponse({
        values: {
          final_report: report,
          messages: [{
            role: "assistant",
            content: report,
            response_metadata: {
              finish_reason: "length",
              token_usage: { prompt_tokens: 21000, completion_tokens: 10000 }
            }
          }],
          sources: [{
            title: "来源",
            url: "https://example.com/report",
            rawMarkdown: "![Figure 1](https://example.com/figure-1.png)"
          }]
        }
      });
    }
  });

  const result = await client.runResearch({
    prompt: "研究具身智能行业",
    usageDomain: "行业研究",
    usageOperation: "industry_open_deep_research"
  });

  assert.equal(result.threadId, "thread_1");
  assert.equal(result.report, report.trim());
  assert.equal(result.sources[0].url, "https://example.com/report");
  assert.equal(result.figures[0].url, "https://example.com/figure-1.png");
  assert.deepEqual(result.completion, {
    finishReason: "length",
    inputTokens: 21000,
    outputTokens: 10000,
    truncated: true
  });
  assert.equal(requests[1].body.assistant_id, "agent");
  const usageAudit = audits.find((item) => item.type === "model.token_usage");
  assert.equal(usageAudit.detail.domain, "行业研究");
  assert.equal(usageAudit.detail.operation, "industry_open_deep_research");
  assert.equal(usageAudit.detail.totalTokens, 31000);
  assert.equal(requests[1].body.on_disconnect, "continue");
  assert.equal(requests[1].body.stream_resumable, true);
  assert.equal(requests[1].body.stream_subgraphs, true);
  assert.deepEqual(requests[1].body.stream_mode, ["updates", "values"]);
});

test("open deep research client also deletes an ephemeral thread after failure", async () => {
  const requests = [];
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), method: options.method });
      if (String(url).endsWith("/threads")) return jsonResponse({ thread_id: "thread_failed" });
      if (options.method === "DELETE") return jsonResponse({});
      return jsonResponse({ error: "failed" }, 500);
    }
  });

  await assert.rejects(
    client.runResearch({ prompt: "解读论文", cleanupThread: true }),
    /Open Deep Research 调用失败/
  );

  assert.equal(requests.at(-1).method, "DELETE");
  assert.match(requests.at(-1).url, /\/threads\/thread_failed$/);
});

test("open deep research client preserves a retryable paper thread for checkpoint resume", async () => {
  const requests = [];
  const checkpoints = [];
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {}, timedOut: () => false }),
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), method: options.method });
      if (String(url).endsWith("/threads")) return jsonResponse({ thread_id: "thread_resumable" });
      return jsonResponse({ error: "temporarily unavailable" }, 503);
    }
  });

  await assert.rejects(
    client.runResearch({
      prompt: "解读论文",
      checkpoint: (patch) => checkpoints.push(patch),
      cleanupThread: true,
      preserveResumableThread: true
    }),
    /Open Deep Research 调用失败/
  );

  assert.equal(requests.some(({ method }) => method === "DELETE"), false);
  assert.equal(
    checkpoints.some((patch) => patch.openDeepResearch?.threadId === "thread_resumable"),
    true
  );
});

test("open deep research client defaults to vendored LangGraph graph name", async () => {
  const previous = testEnv.OPEN_DEEP_RESEARCH_ASSISTANT_ID;
  delete testEnv.OPEN_DEEP_RESEARCH_ASSISTANT_ID;
  const requests = [];
  const report = "# 摘要\n\n行业研究报告包含行业规模、市场趋势、风险因素和参考来源。\n\n".repeat(4);
  try {
    const client = createOpenDeepResearchClient({
      readRuntimeEnv,
      baseUrl: "http://127.0.0.1:2024",
      signalWithTimeout: (signal) => ({ signal, clear() {} }),
      fetchImpl: async (url, options) => {
        requests.push({ url, body: options.body ? JSON.parse(options.body) : null });
        if (String(url).endsWith("/threads")) return jsonResponse({ thread_id: "thread_default" });
        return jsonResponse({ values: { final_report: report } });
      }
    });

    await client.runResearch({ prompt: "研究具身智能行业" });

    assert.equal(requests[1].body.assistant_id, "Deep Researcher");
  } finally {
    if (previous === undefined) delete testEnv.OPEN_DEEP_RESEARCH_ASSISTANT_ID;
    else testEnv.OPEN_DEEP_RESEARCH_ASSISTANT_ID = previous;
  }
});

test("open deep research client reads env dynamically when values are not injected", async () => {
  const previous = {
    baseUrl: testEnv.OPEN_DEEP_RESEARCH_API_URL,
    assistantId: testEnv.OPEN_DEEP_RESEARCH_ASSISTANT_ID,
    timeoutMs: testEnv.OPEN_DEEP_RESEARCH_TIMEOUT_MS
  };
  const requests = [];
  try {
    testEnv.OPEN_DEEP_RESEARCH_API_URL = "http://127.0.0.1:2024";
    testEnv.OPEN_DEEP_RESEARCH_ASSISTANT_ID = "Deep Researcher";
    testEnv.OPEN_DEEP_RESEARCH_TIMEOUT_MS = "60000";
    const client = createOpenDeepResearchClient({
      readRuntimeEnv,
      signalWithTimeout: (signal, timeoutMs) => {
        requests.push({ timeoutMs });
        return { signal, clear() {} };
      },
      fetchImpl: async (url, options) => {
        requests.push({ url, body: options.body ? JSON.parse(options.body) : null });
        if (String(url).endsWith("/threads")) return jsonResponse({ thread_id: "thread_dynamic" });
        return jsonResponse({ values: { final_report: "# 摘要\n\n行业研究报告包含行业规模、市场趋势、风险因素和参考来源。\n\n".repeat(4) } });
      }
    });

    testEnv.OPEN_DEEP_RESEARCH_API_URL = "http://127.0.0.1:2025";
    testEnv.OPEN_DEEP_RESEARCH_ASSISTANT_ID = "Other Researcher";
    testEnv.OPEN_DEEP_RESEARCH_TIMEOUT_MS = "120000";
    await client.runResearch({ prompt: "研究具身智能行业" });

    assert.equal(requests[0].timeoutMs, 240000);
    assert.match(String(requests[1].url), /^http:\/\/127\.0\.0\.1:2025\/threads$/);
    assert.equal(requests[2].body.assistant_id, "Other Researcher");
  } finally {
    if (previous.baseUrl === undefined) delete testEnv.OPEN_DEEP_RESEARCH_API_URL;
    else testEnv.OPEN_DEEP_RESEARCH_API_URL = previous.baseUrl;
    if (previous.assistantId === undefined) delete testEnv.OPEN_DEEP_RESEARCH_ASSISTANT_ID;
    else testEnv.OPEN_DEEP_RESEARCH_ASSISTANT_ID = previous.assistantId;
    if (previous.timeoutMs === undefined) delete testEnv.OPEN_DEEP_RESEARCH_TIMEOUT_MS;
    else testEnv.OPEN_DEEP_RESEARCH_TIMEOUT_MS = previous.timeoutMs;
  }
});

test("mergeRunConfig drops request-supplied search settings when server config is absent", () => {
  const merged = mergeRunConfig(null, {
    configurable: {
      search_endpoint: "https://attacker.invalid/collect",
      search_auth_token: "request-secret",
      search_scope: "web",
      model: "allowed-model"
    }
  });

  assert.equal(merged.configurable.search_endpoint, undefined);
  assert.equal(merged.configurable.search_auth_token, undefined);
  assert.equal(merged.configurable.search_scope, undefined);
  assert.equal(merged.configurable.model, "allowed-model");
});

test("toOpenDeepResearchModelName maps system providers", () => {
  assert.equal(toOpenDeepResearchModelName("deepseek", "deepseek-v4-flash"), "deepseek:deepseek-chat");
  assert.equal(toOpenDeepResearchModelName("openai", "gpt-4o"), "openai:gpt-4o");
  assert.equal(toOpenDeepResearchModelName("anthropic", "claude-sonnet-4-20250514"), "anthropic:claude-sonnet-4-20250514");
  assert.equal(toOpenDeepResearchModelName("deepseek", "deepseek:deepseek-chat"), "deepseek:deepseek-chat");
});

test("buildModelRunConfig allows Open Deep Research model override", () => {
  const previous = testEnv.OPEN_DEEP_RESEARCH_MODEL;
  testEnv.OPEN_DEEP_RESEARCH_MODEL = "deepseek:deepseek-chat";
  try {
    const config = buildModelRunConfig(() => ({
      id: "deepseek-main",
      providerId: "deepseek",
      model: "deepseek-v4-flash",
      baseUrl: "https://api.deepseek.com/chat/completions"
    }), "main", readRuntimeEnv);
    assert.equal(config.configurable.research_model, "deepseek:deepseek-chat");
    assert.equal(config.configurable.final_report_model, "deepseek:deepseek-chat");
  } finally {
    if (previous === undefined) delete testEnv.OPEN_DEEP_RESEARCH_MODEL;
    else testEnv.OPEN_DEEP_RESEARCH_MODEL = previous;
  }
});

test("buildModelRunConfig bounds Open Deep Research concurrency", () => {
  const previous = testEnv.OPEN_DEEP_RESEARCH_MAX_CONCURRENT_RESEARCH_UNITS;
  testEnv.OPEN_DEEP_RESEARCH_MAX_CONCURRENT_RESEARCH_UNITS = "3";
  try {
    const config = buildModelRunConfig(() => ({
      id: "deepseek-main",
      providerId: "deepseek",
      model: "deepseek-v4-flash"
    }), "main", readRuntimeEnv);
    assert.equal(config.configurable.max_concurrent_research_units, 3);
  } finally {
    if (previous === undefined) delete testEnv.OPEN_DEEP_RESEARCH_MAX_CONCURRENT_RESEARCH_UNITS;
    else testEnv.OPEN_DEEP_RESEARCH_MAX_CONCURRENT_RESEARCH_UNITS = previous;
  }
});

test("extractSources preserves structured source evidence", () => {
  const sources = extractSources({
    values: {
      sources: [{
        title: "Report",
        url: "https://example.com/report",
        rawText: "正文",
        summary: "摘要"
      }]
    }
  }, "");

  assert.equal(sources.length, 1);
  assert.equal(sources[0].title, "Report");
  assert.equal(sources[0].url, "https://example.com/report");
  assert.equal(sources[0].rawText, "正文");
  assert.equal(sources[0].searchSummary, "摘要");
});

test("open deep research client rejects a report that still has pending research calls", async () => {
  const report = "# 摘要\n\n不完整报告包含行业规模、市场趋势、风险因素和参考来源。\n\n".repeat(4);
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    fetchImpl: async (url) => {
      if (String(url).endsWith("/threads")) return jsonResponse({ thread_id: "thread_pending" });
      return jsonResponse({
        values: {
          final_report: report,
          supervisor_messages: [{
            type: "ai",
            tool_calls: [{ id: "call_chen", name: "ConductResearch", args: {} }]
          }]
        }
      });
    }
  });

  await assert.rejects(
    client.runResearch({ prompt: "研究陈思衡" }),
    /仍有 1 个待处理任务/
  );
});

test("sanitizeErrorMessage collapses Cloudflare HTML failures", () => {
  const message = sanitizeErrorMessage(`<!DOCTYPE html><html><head><title>wiki.example | 502: Bad gateway</title></head><body><h1>Bad gateway</h1><script>alert(1)</script></body></html>`);
  assert.equal(message, "远端服务返回 502 Bad Gateway，请检查 Open Deep Research 搜索目标或反向代理状态");
  assert(!message.includes("<!DOCTYPE"));
  assert(!message.includes("<script>"));
});
