"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const testEnv = {};
const readRuntimeEnv = name => testEnv[name];
const {
  buildModelRunConfig,
  createOpenDeepResearchClient
} = require("../ai/open-deep-research-client.js");

test("buildModelRunConfig allows separate models for ODR roles", () => {
  const previous = {
    summarization: testEnv.OPEN_DEEP_RESEARCH_SUMMARIZATION_MODEL,
    research: testEnv.OPEN_DEEP_RESEARCH_RESEARCH_MODEL,
    compression: testEnv.OPEN_DEEP_RESEARCH_COMPRESSION_MODEL,
    finalReport: testEnv.OPEN_DEEP_RESEARCH_FINAL_REPORT_MODEL
  };
  testEnv.OPEN_DEEP_RESEARCH_SUMMARIZATION_MODEL = "openai:gpt-4.1-mini";
  testEnv.OPEN_DEEP_RESEARCH_RESEARCH_MODEL = "deepseek:deepseek-reasoner";
  testEnv.OPEN_DEEP_RESEARCH_COMPRESSION_MODEL = "deepseek:deepseek-chat";
  testEnv.OPEN_DEEP_RESEARCH_FINAL_REPORT_MODEL = "openai:gpt-5";
  try {
    const config = buildModelRunConfig(() => ({
      id: "deepseek-main",
      providerId: "deepseek",
      model: "deepseek-chat"
    }), "main", readRuntimeEnv);
    assert.equal(config.configurable.summarization_model, "openai:gpt-4.1-mini");
    assert.equal(config.configurable.research_model, "deepseek:deepseek-reasoner");
    assert.equal(config.configurable.compression_model, "deepseek:deepseek-chat");
    assert.equal(config.configurable.final_report_model, "openai:gpt-5");
  } finally {
    restoreEnv("OPEN_DEEP_RESEARCH_SUMMARIZATION_MODEL", previous.summarization);
    restoreEnv("OPEN_DEEP_RESEARCH_RESEARCH_MODEL", previous.research);
    restoreEnv("OPEN_DEEP_RESEARCH_COMPRESSION_MODEL", previous.compression);
    restoreEnv("OPEN_DEEP_RESEARCH_FINAL_REPORT_MODEL", previous.finalReport);
  }
});

test("open deep research client creates a durable background run and checkpoints run id", async () => {
  const requests = [];
  const checkpoints = [];
  const report = "# 摘要\n\n后台研究报告包含行业规模、市场趋势、风险因素和参考来源。\n\n".repeat(4);
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    fetchImpl: async (url, options) => {
      requests.push({
        url: String(url),
        method: options.method,
        body: options.body ? JSON.parse(options.body) : null
      });
      if (String(url).endsWith("/threads")) return jsonResponse({ thread_id: "thread_background" });
      if (options.method === "POST") return jsonResponse({ run_id: "run_background", status: "pending" });
      if (String(url).endsWith("/runs/run_background")) {
        return jsonResponse({ run_id: "run_background", status: "success" });
      }
      return jsonResponse({ values: { final_report: report } });
    }
  });

  const result = await client.runResearch({
    prompt: "研究具身智能行业",
    checkpoint: async (patch) => checkpoints.push(patch)
  });

  assert.equal(result.threadId, "thread_background");
  assert.equal(result.runId, "run_background");
  assert.match(requests[1].url, /\/threads\/thread_background\/runs$/);
  assert.equal(requests[1].body.on_disconnect, "continue");
  assert.equal(requests[1].body.stream_resumable, true);
  assert.equal(requests[1].body.durability, "sync");
  assert.ok(checkpoints.some((patch) => patch.openDeepResearch?.runId === "run_background"));
  assert.equal(checkpoints.at(-1).openDeepResearch.status, "completed");
  assert.equal(checkpoints.at(-1).openDeepResearch.runId, "run_background");
});

test("open deep research client resumes a durable run by run id", async () => {
  const requests = [];
  const report = "# 摘要\n\n恢复出的后台研究报告包含市场趋势、风险因素和参考来源。\n\n".repeat(4);
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), method: options.method });
      if (String(url).endsWith("/runs/run_existing")) {
        return jsonResponse({ run_id: "run_existing", status: "success" });
      }
      return jsonResponse({ values: { final_report: report } });
    }
  });

  const result = await client.runResearch({
    prompt: "研究具身智能行业",
    resume: { threadId: "thread_existing", runId: "run_existing", assistantId: "agent" }
  });

  assert.equal(result.threadId, "thread_existing");
  assert.equal(result.runId, "run_existing");
  assert.equal(result.recovered, true);
  assert.equal(requests.some((request) => request.method === "POST"), false);
});

test("open deep research client replaces a missing checkpoint once and records recovery", async () => {
  const requests = [];
  const checkpoints = [];
  const report = "# 摘要\n\n灾难恢复后的研究报告包含市场趋势、风险因素和参考来源。\n\n".repeat(4);
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    pollRetryPolicy: { maxAttempts: 2, baseDelayMs: 0 },
    fetchImpl: async (url, options) => {
      const request = {
        url: String(url),
        method: options.method,
        body: options.body ? JSON.parse(options.body) : null
      };
      requests.push(request);
      if (request.url.endsWith("/threads/thread_old/runs/run_old")) {
        return jsonResponse({ detail: "Thread not found" }, 404);
      }
      if (request.url.endsWith("/threads") && request.method === "POST") {
        return jsonResponse({ thread_id: "thread_recovered" });
      }
      if (request.url.endsWith("/threads/thread_recovered/runs") && request.method === "POST") {
        return jsonResponse({ run_id: "run_recovered", status: "pending" });
      }
      if (request.url.endsWith("/runs/run_recovered")) {
        return jsonResponse({ run_id: "run_recovered", status: "success" });
      }
      return jsonResponse({ values: { final_report: report } });
    }
  });

  const result = await client.runResearch({
    prompt: "研究具身智能行业",
    resume: {
      threadId: "thread_old",
      runId: "run_old",
      assistantId: "agent",
      recoveryCount: 0
    },
    checkpoint: async (patch) => checkpoints.push(patch)
  });

  assert.equal(result.threadId, "thread_recovered");
  assert.equal(result.runId, "run_recovered");
  assert.equal(result.recoveredFromMissingCheckpoint, true);
  assert.equal(result.recoveryCount, 1);
  assert.equal(result.previousThreadId, "thread_old");
  assert.equal(
    requests.filter((request) => request.url.endsWith("/threads") && request.method === "POST").length,
    1
  );
  const recoveryCheckpoint = checkpoints.find((patch) => (
    patch.openDeepResearch?.status === "recovering_missing_checkpoint"
  ));
  assert.equal(recoveryCheckpoint.openDeepResearch.recoveryCount, 1);
  assert.equal(recoveryCheckpoint.openDeepResearch.previousRunId, "run_old");
});

test("open deep research client fails closed when missing-state recovery is exhausted", async () => {
  const requests = [];
  const checkpoints = [];
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    pollRetryPolicy: { maxAttempts: 2, baseDelayMs: 0 },
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), method: options.method });
      return jsonResponse({ detail: "Thread not found" }, 404);
    }
  });

  await assert.rejects(
    client.runResearch({
      prompt: "研究具身智能行业",
      resume: {
        threadId: "thread_old",
        runId: "run_old",
        assistantId: "agent",
        recoveryCount: 1
      },
      checkpoint: async (patch) => checkpoints.push(patch)
    }),
    (error) => {
      assert.equal(error.code, "OPEN_DEEP_RESEARCH_RECOVERY_EXHAUSTED");
      assert.equal(error.recoveryCount, 1);
      assert.match(error.message, /自动恢复次数已达上限 1/);
      return true;
    }
  );
  assert.equal(requests.some((request) => request.method === "POST"), false);
  assert.equal(
    checkpoints.some((patch) => (
      patch.openDeepResearch?.status === "missing_checkpoint_recovery_exhausted"
    )),
    true
  );
});

test("open deep research client waits through a transient missing resume state", async () => {
  const requests = [];
  let runReads = 0;
  const report = "# 摘要\n\n服务重启后恢复的研究报告包含事实、风险和参考来源。\n\n".repeat(4);
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    pollRetryPolicy: { maxAttempts: 2, baseDelayMs: 0 },
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), method: options.method });
      if (String(url).endsWith("/runs/run_existing")) {
        runReads += 1;
        if (runReads === 1) return jsonResponse({ detail: "Thread not found" }, 404);
        return jsonResponse({ run_id: "run_existing", status: "success" });
      }
      return jsonResponse({ values: { final_report: report } });
    }
  });

  const result = await client.runResearch({
    prompt: "研究 AI 基础设施",
    resume: {
      threadId: "thread_existing",
      runId: "run_existing",
      assistantId: "agent",
      recoveryCount: 0
    }
  });

  assert.equal(result.threadId, "thread_existing");
  assert.equal(result.runId, "run_existing");
  assert.equal(runReads, 2);
  assert.equal(requests.some((request) => request.method === "POST"), false);
});

test("open deep research client retries a bounded poll request timeout", async () => {
  const requests = [];
  let runReads = 0;
  const report = "# 摘要\n\n状态读取超时后恢复的研究报告包含事实、风险和参考来源。\n\n".repeat(4);
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    pollRequestTimeoutMs: 5,
    pollRetryPolicy: { maxAttempts: 2, baseDelayMs: 0 },
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), method: options.method });
      if (String(url).endsWith("/runs/run_existing")) {
        runReads += 1;
        if (runReads === 1) return waitForAbort(options.signal);
        return jsonResponse({ run_id: "run_existing", status: "success" });
      }
      return jsonResponse({ values: { final_report: report } });
    }
  });

  const result = await client.runResearch({
    prompt: "研究 AI 基础设施",
    resume: { threadId: "thread_existing", runId: "run_existing", assistantId: "agent" }
  });

  assert.equal(result.report, report.trim());
  assert.equal(runReads, 2);
  assert.equal(requests.some((request) => request.url.includes("/cancel?")), false);
});

test("open deep research client interrupts an active background run after a local abort", async () => {
  const requests = [];
  const abortError = new Error("cancelled by worker shutdown");
  abortError.name = "AbortError";
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    isAbortError: (error) => error === abortError,
    fetchImpl: async (url, options) => {
      const request = { url: String(url), method: options.method };
      requests.push(request);
      if (request.url.endsWith("/threads") && request.method === "POST") {
        return jsonResponse({ thread_id: "thread_abort" });
      }
      if (request.url.endsWith("/threads/thread_abort/runs") && request.method === "POST") {
        return jsonResponse({ run_id: "run_abort", status: "pending" });
      }
      if (request.url.includes("/runs/run_abort/cancel?wait=false&action=interrupt")) {
        return jsonResponse({ ok: true });
      }
      if (request.url.endsWith("/runs/run_abort")) throw abortError;
      return jsonResponse({});
    }
  });

  await assert.rejects(client.runResearch({ prompt: "研究 AI 基础设施" }), abortError);
  assert.equal(requests.some((request) => (
    request.method === "POST"
      && request.url.endsWith("/runs/run_abort/cancel?wait=false&action=interrupt")
  )), true);
});

test("open deep research client records an explicit retryable timeout", async () => {
  const requests = [];
  const checkpoints = [];
  const abortError = new Error("The operation was aborted");
  abortError.name = "AbortError";
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    timeoutMs: 40 * 60 * 1000,
    completionGraceMs: 2 * 60 * 1000,
    signalWithTimeout: (signal, timeoutMs) => ({
      signal,
      timedOut: () => timeoutMs === 42 * 60 * 1000,
      clear() {}
    }),
    isAbortError: (error) => error?.name === "AbortError",
    fetchImpl: async (url, options) => {
      const request = { url: String(url), method: options.method };
      requests.push(request);
      if (request.url.endsWith("/threads") && request.method === "POST") {
        return jsonResponse({ thread_id: "thread_timeout" });
      }
      if (request.url.endsWith("/threads/thread_timeout/runs") && request.method === "POST") {
        return jsonResponse({ run_id: "run_timeout", status: "pending" });
      }
      if (request.url.includes("/runs/run_timeout/cancel?wait=false&action=interrupt")) {
        return jsonResponse({ ok: true });
      }
      if (request.url.endsWith("/runs/run_timeout")) throw abortError;
      return jsonResponse({});
    }
  });

  await assert.rejects(
    client.runResearch({
      prompt: "研究超时恢复",
      cleanupThread: true,
      checkpoint: async (patch) => checkpoints.push(patch)
    }),
    (error) => {
      assert.equal(error.code, "OPEN_DEEP_RESEARCH_TIMEOUT");
      assert.equal(error.retryable, true);
      assert.match(error.message, /超过 42 分钟/);
      assert.match(error.message, /checkpoint 已保留/);
      return true;
    }
  );
  const timeoutCheckpoint = checkpoints.find((patch) => (
    patch.openDeepResearch?.status === "timed_out"
  ));
  assert.equal(timeoutCheckpoint.openDeepResearch.threadId, "thread_timeout");
  assert.equal(timeoutCheckpoint.openDeepResearch.runId, "run_timeout");
  assert.equal(timeoutCheckpoint.openDeepResearch.retryable, true);
  assert.equal(requests.some((request) => request.url.includes("/cancel?")), true);
  assert.equal(requests.some((request) => (
    request.method === "DELETE" && request.url.endsWith("/threads/thread_timeout")
  )), true);
});

test("open deep research client retries transient polling without cancelling the active run", async () => {
  const requests = [];
  const checkpoints = [];
  let runPolls = 0;
  const report = "# 报告\n\n瞬时断连恢复后的正文。";
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    pollRetryPolicy: { maxAttempts: 2, baseDelayMs: 0 },
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), method: options.method });
      if (String(url).endsWith("/threads")) return jsonResponse({ thread_id: "thread_retry" });
      if (options.method === "POST") return jsonResponse({ run_id: "run_retry", status: "pending" });
      if (String(url).endsWith("/runs/run_retry")) {
        runPolls += 1;
        if (runPolls === 1) throw new TypeError("fetch failed");
        return jsonResponse({ run_id: "run_retry", status: "success" });
      }
      return jsonResponse({ values: { final_report: report } });
    }
  });

  const result = await client.runResearch({
    prompt: "研究 Agent OS",
    checkpoint: async (patch) => checkpoints.push(patch)
  });

  assert.equal(result.report, report);
  assert.equal(runPolls, 2);
  assert.equal(checkpoints.some((patch) => patch.openDeepResearch?.status === "transport_retrying"), true);
  assert.equal(requests.some((request) => request.url.includes("/cancel?")), false);
});

test("open deep research client leaves a run alive after polling retries are exhausted", async () => {
  const requests = [];
  const checkpoints = [];
  const client = createOpenDeepResearchClient({
    readRuntimeEnv,
    baseUrl: "http://127.0.0.1:2024",
    assistantId: "agent",
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    pollRetryPolicy: { maxAttempts: 2, baseDelayMs: 0 },
    fetchImpl: async (url, options) => {
      requests.push({ url: String(url), method: options.method });
      if (String(url).endsWith("/threads")) return jsonResponse({ thread_id: "thread_alive" });
      if (options.method === "POST") return jsonResponse({ run_id: "run_alive", status: "pending" });
      throw new TypeError("fetch failed");
    }
  });

  await assert.rejects(
    client.runResearch({
      prompt: "研究 Agent OS",
      checkpoint: async (patch) => checkpoints.push(patch)
    }),
    (error) => error.retryable === true
  );
  assert.equal(checkpoints.some((patch) => (
    patch.openDeepResearch?.status === "transport_retry_exhausted"
  )), true);
  assert.equal(requests.some((request) => request.url.includes("/cancel?")), false);
});

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload)
  };
}

function waitForAbort(signal) {
  return new Promise((_resolve, reject) => {
    const rejectAbort = () => {
      const error = new Error("This operation was aborted");
      error.name = "AbortError";
      reject(error);
    };
    if (signal?.aborted) rejectAbort();
    else signal?.addEventListener?.("abort", rejectAbort, { once: true });
  });
}

function restoreEnv(name, value) {
  if (value === undefined) delete testEnv[name];
  else testEnv[name] = value;
}
