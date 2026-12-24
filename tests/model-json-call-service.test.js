const { testEnv } = require("./helpers/env.js");
const assert = require("node:assert/strict");
const test = require("node:test");
const { callModelJsonWithRetry, runModelJsonAttempt, withHardTimeout } = require("../ai/model-json-call-service.js");
const { signalWithTimeout } = require("../storage/jobs/job-abort.js");

test("model json call service retries failed attempts and audits retry", async () => {
  const previousAttempts = testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
  const previousDelay = testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS;
  testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = "2";
  testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS = "0";
  const audits = [];
  const progress = [];
  let attempts = 0;
  let cleared = 0;
  try {
    const result = await callModelJsonWithRetry({
      label: "字段生成",
      operation: "company_field",
      timeoutMs: 1000,
      context: { reportProgress: (event) => progress.push(event) },
      signalWithTimeout: () => ({ signal: undefined, clear: () => { cleared += 1; } }),
      appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
      auditMeta: { field: "公司简介" },
      run: async () => {
        attempts += 1;
        if (attempts === 1) throw new Error("temporary failure");
        return { ok: true };
      }
    });

    assert.deepEqual(result, { ok: true });
    assert.equal(attempts, 2);
    assert.equal(cleared, 2);
    const retry = audits.find((event) => event.type === "model.deepseek.request_retry");
    assert.equal(retry.detail.nextAttempt, 2);
    assert.equal(audits.some((event) => event.type === "model.request.issue"), true);
    assert.equal(audits.some((event) => event.type === "model.request.recovered"), true);
    assert.equal(progress[0].status, "retrying");
  } finally {
    if (previousAttempts === undefined) delete testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS;
    else testEnv.DEEPSEEK_MODEL_MAX_ATTEMPTS = previousAttempts;
    if (previousDelay === undefined) delete testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS;
    else testEnv.DEEPSEEK_MODEL_RETRY_DELAY_MS = previousDelay;
  }
});

test("model json call service returns first successful attempt without retry progress", async () => {
  const audits = [];
  const progress = [];
  let cleared = 0;
  const result = await callModelJsonWithRetry({
    label: "摘要生成",
    operation: "summary",
    timeoutMs: 100,
    context: { reportProgress: (event) => progress.push(event) },
    signalWithTimeout: () => ({ signal: undefined, clear: () => { cleared += 1; } }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    run: async () => ({ value: 1 })
  });

  assert.deepEqual(result, { value: 1 });
  assert.equal(cleared, 1);
  assert.equal(progress.length, 0);
  assert.equal(audits.some((event) => event.type === "model.deepseek.request_retry"), false);
});

test("model json call service does not retry an aborted context", async () => {
  let attempts = 0;
  const signal = { aborted: true, throwIfAborted: () => { throw new Error("aborted"); } };

  await assert.rejects(callModelJsonWithRetry({
    label: "字段生成",
    operation: "field",
    timeoutMs: 100,
    context: { signal },
    signalWithTimeout: () => ({ signal, clear: () => {} }),
    appendAuditEvent: async () => {},
    run: async () => { attempts += 1; }
  }), /aborted/);
  assert.equal(attempts, 0);
});

test("model json call service does not retry a permanent HTTP 402 failure", async () => {
  let attempts = 0;
  await assert.rejects(callModelJsonWithRetry({
    label: "字段生成",
    operation: "field",
    timeoutMs: 100,
    maxAttempts: 3,
    retryDelayMs: 0,
    context: {},
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} }),
    appendAuditEvent: async () => {},
    run: async () => {
      attempts += 1;
      throw new Error("字段生成 HTTP 402");
    }
  }), /HTTP 402/);

  assert.equal(attempts, 1);
});

test("model json attempt always clears timeout resources", async () => {
  let cleared = 0;
  await assert.rejects(runModelJsonAttempt({
    label: "字段生成",
    timeoutMs: 20,
    context: {},
    signalWithTimeout: () => ({ signal: undefined, clear: () => { cleared += 1; } }),
    run: async () => { throw new Error("request failed"); }
  }), /request failed/);
  assert.equal(cleared, 1);
});

test("model json call retries a request timeout instead of treating it as user cancellation", async () => {
  let attempts = 0;
  await assert.rejects(callModelJsonWithRetry({
    label: "来源主体审校",
    operation: "source_relevance",
    timeoutMs: 1,
    maxAttempts: 2,
    retryDelayMs: 0,
    context: {},
    signalWithTimeout,
    appendAuditEvent: async () => {},
    run: async (signal) => {
      attempts += 1;
      await new Promise((_resolve, reject) => {
        const abort = () => {
          const error = new Error("This operation was aborted");
          error.name = "AbortError";
          reject(error);
        };
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
      });
    }
  }), (error) => {
    assert.equal(error.name, "ModelRequestTimeoutError");
    assert.equal(error.code, "MODEL_REQUEST_TIMEOUT");
    assert.match(error.message, /timeout after 1ms/);
    return true;
  });
  assert.equal(attempts, 2);
});

test("hard timeout resolves rejects and ignores late completion", async () => {
  assert.equal(await withHardTimeout(async () => "ok", 50, "timeout"), "ok");
  await assert.rejects(withHardTimeout(async () => { throw new Error("failed"); }, 50, "timeout"), /failed/);
  await assert.rejects(withHardTimeout(() => new Promise((resolve) => setTimeout(() => resolve("late"), 20)), 1, "hard timeout"), /hard timeout/);
});

test("model JSON calls stop when the company generation budget is exhausted", async () => {
  let calls = 0;
  const budget = {
    remainingMs: () => 0,
    snapshot: () => ({ remainingMs: 0 })
  };
  await assert.rejects(callModelJsonWithRetry({
    label: "budgeted field",
    operation: "field",
    timeoutMs: 50,
    maxAttempts: 2,
    context: { companyGenerationBudget: budget },
    signalWithTimeout: () => ({ signal: undefined, clear() {} }),
    appendAuditEvent: async () => {},
    run: async () => { calls += 1; return {}; }
  }), (error) => error.code === "OPERATION_TIME_BUDGET_EXCEEDED");
  assert.equal(calls, 0);
});
