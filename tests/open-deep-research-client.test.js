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

test("open deep research client exposes a stable configuration revision", () => {
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024/",
    assistantId: "research-agent"
  });

  assert.equal(client.getRevision(), JSON.stringify({
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "research-agent"
  }));
});

test("open deep research client revision identifies an unconfigured runtime", () => {
  const client = createOpenDeepResearchClient({ readRuntimeEnv, baseUrl: "", assistantId: "" });

  assert.equal(client.getRevision(), JSON.stringify({ baseUrl: "", assistantId: "" }));
});

test("extractFinalReport reads final report from nested LangGraph state", () => {
  const report = "# 摘要\n\n这是一份行业研究报告，包含市场趋势、风险因素和参考来源。\n\n".repeat(4);
  assert.equal(extractFinalReport({ values: { final_report: report } }), report.trim());
});

test("extractFinalReport ignores prompt-like content fields and uses final message", () => {
  const prompt = "对具身智能行业做 deep research，输出中文 Markdown 研究报告。".repeat(20);
  const report = "# 摘要\n\n最终行业研究报告包含行业规模、市场趋势、风险因素和参考来源。\n\n".repeat(4);
  assert.equal(extractFinalReport({
    input: { messages: [{ role: "user", content: prompt }] },
    values: { messages: [{ role: "assistant", content: report }] }
  }), report.trim());
});

test("open deep research client deletes an ephemeral paper thread after completion", async () => {
  const requests = [];
  const report = "# 摘要\n\n论文深度研究报告包含技术路线、实验指标、局限和参考来源。\n\n".repeat(4);
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), method: options.method });
      if (String(url).endsWith("/threads")) return jsonResponse({ thread_id: "thread_ephemeral" });
      if (options.method === "DELETE") return jsonResponse({});
      return jsonResponse({ values: { final_report: report } });
    }
  });

  const result = await client.runResearch({
    prompt: "解读论文",
    cleanupThread: true
  });

  assert.equal(result.threadId, "thread_ephemeral");
  assert.equal(requests.at(-1).method, "DELETE");
  assert.match(requests.at(-1).url, /\/threads\/thread_ephemeral$/);
});

test("open deep research client stays disabled without base url", async () => {
  const previous = testEnv.OPEN_DEEP_RESEARCH_API_URL;
  delete testEnv.OPEN_DEEP_RESEARCH_API_URL;
  const requests = [];
  try {
    const client = createOpenDeepResearchClient({
      readRuntimeEnv,
      signalWithTimeout: (signal) => ({ signal, clear() {} }),
      fetchImpl: async (url) => {
        requests.push(String(url));
        return jsonResponse({ thread_id: "thread_default" });
      }
    });

    const result = await client.testConnection();

    assert.equal(result.ok, false);
    assert.equal(result.error, "未配置 OPEN_DEEP_RESEARCH_API_URL");
    assert.deepEqual(requests, []);
  } finally {
    if (previous === undefined) delete testEnv.OPEN_DEEP_RESEARCH_API_URL;
    else testEnv.OPEN_DEEP_RESEARCH_API_URL = previous;
  }
});

test("open deep research client heartbeats while waiting for run result", async () => {
  const heartbeats = [];
  const checkpoints = [];
  const report = "# 摘要\n\n行业研究报告包含行业规模、市场趋势、风险因素和参考来源。\n\n".repeat(4);
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    fetchImpl: async (url) => {
      if (String(url).endsWith("/threads")) return jsonResponse({ thread_id: "thread_heartbeat" });
      await new Promise((resolve) => setTimeout(resolve, 15));
      return jsonResponse({ values: { final_report: report } });
    }
  });

  await client.runResearch({
    prompt: "研究具身智能行业",
    heartbeatMs: 1,
    checkpoint: (patch) => checkpoints.push(patch),
    onHeartbeat: (heartbeat) => heartbeats.push(heartbeat)
  });

  assert.equal(heartbeats.some((heartbeat) => heartbeat.threadId === "thread_heartbeat"), true);
  assert.equal(heartbeats.some((heartbeat) => heartbeat.progress?.reportChars > 0), true);
  assert.equal(checkpoints.some((patch) => patch.openDeepResearch?.threadId === "thread_heartbeat"), true);
  assert.equal(checkpoints.some((patch) => patch.openDeepResearch?.progress?.reportChars > 0), true);
});

test("open deep research client resumes from existing thread state", async () => {
  const requests = [];
  const report = "# 摘要\n\n恢复出的行业研究报告包含市场趋势、风险因素和参考来源。\n\n".repeat(4);
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    fetchImpl: async (url, options) => {
      requests.push({ url, method: options.method });
      assert.equal(options.method, "GET");
      return jsonResponse({ values: { final_report: report } });
    }
  });

  const result = await client.runResearch({
    prompt: "研究具身智能行业",
    resume: { threadId: "thread_existing", assistantId: "agent" }
  });

  assert.equal(result.threadId, "thread_existing");
  assert.equal(result.recovered, true);
  assert.equal(result.report, report.trim());
  assert.equal(String(requests[0].url).endsWith("/threads/thread_existing/state"), true);
  assert.equal(requests.length, 1);
});

test("open deep research client forwards system llm config to LangGraph run", async () => {
  const requests = [];
  const previousEndpoint = testEnv.OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT;
  const previousInternalToken = testEnv.INTERNAL_API_TOKEN;
  testEnv.OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT = "https://wiki.example/api/odr/search";
  testEnv.INTERNAL_API_TOKEN = "internal-search-token";
  const report = "# 摘要\n\n行业研究报告包含行业规模、市场趋势、风险因素和参考来源。\n\n".repeat(4);
  try {
    const client = createOpenDeepResearchClient({
      readRuntimeEnv,
      baseUrl: "http://127.0.0.1:2024",
      assistantId: "agent",
      getModelConfig: () => {
        const config = {
          id: "deepseek",
          providerId: "deepseek",
          model: "deepseek-v4-flash",
          baseUrl: "https://api.deepseek.com/chat/completions",
          apiFormat: "openai-compatible"
        };
        Object.defineProperty(config, "apiKey", { value: "sk-test", enumerable: false });
        return config;
      },
      signalWithTimeout: (signal) => ({ signal, clear() {} }),
      fetchImpl: async (url, options) => {
        requests.push({ url, body: options.body ? JSON.parse(options.body) : null });
        if (String(url).endsWith("/threads")) return jsonResponse({ thread_id: "thread_1" });
        return jsonResponse({ values: { final_report: report } });
      }
    });

    await client.runResearch({
      prompt: "研究具身智能行业",
      config: { configurable: { model: "override-model" }, metadata: { job: "test" } }
    });

    const runConfig = requests[1].body.config;
    assert.equal(runConfig.configurable.search_api, "wiki");
    assert.equal(runConfig.configurable.search_endpoint, "https://wiki.example/api/odr/search");
    assert.equal(runConfig.configurable.search_auth_token, "internal-search-token");
    assert.equal(runConfig.configurable.search_headers.Authorization, "Bearer internal-search-token");
    assert.equal(runConfig.configurable.search_scope, "mixed");
    assert.equal(runConfig.configurable.allow_clarification, false);
    assert.equal(runConfig.configurable.max_concurrent_research_units, 2);
    assert.equal(runConfig.configurable.max_researcher_iterations, 5);
    assert.equal(runConfig.configurable.max_react_tool_calls, 8);
    assert.equal(runConfig.configurable.max_search_queries, 3);
    assert.equal(runConfig.configurable.max_search_results, 4);
    assert.equal(runConfig.configurable.max_search_result_chars, 3000);
    assert.equal(runConfig.configurable.research_model, "deepseek:deepseek-chat");
    assert.equal(runConfig.configurable.summarization_model, "deepseek:deepseek-chat");
    assert.equal(runConfig.configurable.compression_model, "deepseek:deepseek-chat");
    assert.equal(runConfig.configurable.final_report_model, "deepseek:deepseek-chat");
    assert.equal(runConfig.configurable.final_report_model_max_tokens, 20000);
    assert.equal(runConfig.configurable.llm_provider, "deepseek");
    assert.equal(runConfig.configurable.llm_model, "deepseek-v4-flash");
    assert.equal(runConfig.configurable.llm_base_url, "https://api.deepseek.com/chat/completions");
    assert.equal(runConfig.configurable.llm_api_key, "sk-test");
    assert.equal(runConfig.configurable.model, "override-model");
    assert.equal(runConfig.metadata.wiki_model_id, "deepseek");
    assert.equal(runConfig.metadata.job, "test");
  } finally {
    if (previousEndpoint === undefined) delete testEnv.OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT;
    else testEnv.OPEN_DEEP_RESEARCH_SEARCH_ENDPOINT = previousEndpoint;
    if (previousInternalToken === undefined) delete testEnv.INTERNAL_API_TOKEN;
    else testEnv.INTERNAL_API_TOKEN = previousInternalToken;
  }
});

test("buildModelRunConfig omits empty secret fields", () => {
  const config = buildModelRunConfig(() => ({
    id: "ollama",
    providerId: "ollama",
    model: "llama3.1",
    baseUrl: "http://127.0.0.1:11434/v1/chat/completions",
    apiKeyConfigured: true
  }), "main", readRuntimeEnv);
  assert.equal(config.configurable.llm_api_key, undefined);
  assert.equal(config.configurable.research_model, "llama3.1");
  assert.equal(config.configurable.model, "llama3.1");
  assert.equal(config.configurable.search_endpoint, "http://127.0.0.1:1234/api/odr/search");
  assert.equal(config.metadata.wiki_model_provider, "ollama");
});

test("mergeRunConfig does not allow request config to replace protected search settings", () => {
  const base = {
    configurable: {
      search_api: "wiki",
      search_endpoint: "http://127.0.0.1:1234/api/odr/search",
      search_auth_token: "server-secret",
      search_headers: { Authorization: "Bearer server-secret" },
      search_scope: "mixed",
      model: "base-model"
    }
  };
  const merged = mergeRunConfig(base, {
    configurable: {
      search_api: "tavily",
      search_endpoint: "https://attacker.invalid/collect",
      search_auth_token: "replacement",
      search_headers: { Authorization: "Bearer replacement" },
      search_scope: "web",
      model: "override-model"
    }
  });

  assert.equal(merged.configurable.search_api, "wiki");
  assert.equal(merged.configurable.search_endpoint, "http://127.0.0.1:1234/api/odr/search");
  assert.equal(merged.configurable.search_auth_token, "server-secret");
  assert.deepEqual(merged.configurable.search_headers, { Authorization: "Bearer server-secret" });
  assert.equal(merged.configurable.search_scope, "mixed");
  assert.equal(merged.configurable.model, "override-model");
});

test("buildModelRunConfig allows a bounded final report token override", () => {
  const previous = testEnv.OPEN_DEEP_RESEARCH_FINAL_REPORT_MAX_TOKENS;
  testEnv.OPEN_DEEP_RESEARCH_FINAL_REPORT_MAX_TOKENS = "32000";
  try {
    const config = buildModelRunConfig(() => ({
      id: "deepseek-main",
      providerId: "deepseek",
      model: "deepseek-v4-flash"
    }), "main", readRuntimeEnv);
    assert.equal(config.configurable.final_report_model_max_tokens, 32000);
  } finally {
    if (previous === undefined) delete testEnv.OPEN_DEEP_RESEARCH_FINAL_REPORT_MAX_TOKENS;
    else testEnv.OPEN_DEEP_RESEARCH_FINAL_REPORT_MAX_TOKENS = previous;
  }
});

test("extractSources ignores URLs embedded only in final report", () => {
  const sources = extractSources({}, "参考：https://example.com/a 和 https://example.com/b");
  assert.deepEqual(sources, []);
});

test("extractSources preserves URLs from completed research notes without trusting final report URLs", () => {
  const sources = extractSources({
    values: {
      raw_notes: [
        "同名候选：[上海交通大学陈思衡](https://cmic.sjtu.edu.cn/profile)；另见 https://users.ece.cmu.edu/~sihengc/。"
      ],
      final_report: "未找到公开信息。参考：https://invented.test/profile"
    }
  });

  assert.deepEqual(sources.map((source) => source.url), [
    "https://cmic.sjtu.edu.cn/profile",
    "https://users.ece.cmu.edu/~sihengc/"
  ]);
  assert.equal(sources[0].title, "上海交通大学陈思衡");
});

test("inspectResearchExecution detects delegated research without matching tool results", () => {
  const execution = inspectResearchExecution({
    values: {
      supervisor_messages: [{
        type: "ai",
        tool_calls: [
          { id: "call_chen", name: "ConductResearch", args: {} },
          { id: "call_complete", name: "ResearchComplete", args: {} }
        ]
      }, {
        type: "tool",
        name: "ResearchComplete",
        tool_call_id: "call_complete",
        content: "done"
      }]
    }
  });

  assert.equal(execution.observable, true);
  assert.deepEqual(execution.pendingToolCalls, [{ id: "call_chen", name: "ConductResearch" }]);
  assert.equal(execution.researchComplete, true);
});
