"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { executeModelRequest } = require("../ai/model-request-executor.js");
const { testEnv } = require("./helpers/env.js");

test("model request executor owns transport, tracing, parsing and usage recording", async () => {
  const previousTrace = testEnv.MODEL_PROMPT_TRACE_ENABLED;
  testEnv.MODEL_PROMPT_TRACE_ENABLED = "1";
  try {
    const events = [];
    let request = null;
    const result = await executeModelRequest({
    config: { baseUrl: "https://model.test/v1", model: "reasoner", provider: "test" },
    apiKey: "secret",
    label: "结构化测试",
    operation: "structured_test",
    prompt: "只输出 JSON",
    temperature: 0,
    maxTokens: 321,
    responseFormat: { type: "json_object" },
    timeoutMs: 1000,
    maxAttempts: 1,
    context: {},
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    appendAuditEvent: async (type, detail) => events.push({ type, detail }),
    fetchImpl: async (url, options) => {
      request = { url, options, body: JSON.parse(options.body) };
      return {
        ok: true,
        json: async () => ({
          choices: [{ message: { content: "{\"ok\":true}" } }],
          usage: { total_tokens: 4 }
        })
      };
    },
    recordUsage: async (_appendAuditEvent, detail) => events.push({ type: "usage", detail }),
    usage: { type: "测试", meta: { fixture: true } },
    parseResponse: (payload) => JSON.parse(payload.choices[0].message.content)
    });

    assert.equal(request.url, "https://model.test/v1/chat/completions");
    assert.equal(request.options.headers.Authorization, "Bearer secret");
    assert.equal(request.body.max_tokens, 321);
    assert.deepEqual(request.body.response_format, { type: "json_object" });
    assert.deepEqual(result.value, { ok: true });
    assert.equal(events.some(({ type }) => type === "model.prompt_trace.request"), true);
    assert.equal(events.some(({ type }) => type === "model.prompt_trace.response"), true);
    assert.equal(events.find(({ type }) => type === "usage").detail.operation, "structured_test");
  } finally {
    if (previousTrace === undefined) delete testEnv.MODEL_PROMPT_TRACE_ENABLED;
    else testEnv.MODEL_PROMPT_TRACE_ENABLED = previousTrace;
  }
});

test("model request executor omits empty authorization and exposes HTTP status", async () => {
  let headers = null;
  await assert.rejects(executeModelRequest({
    config: { baseUrl: "https://model.test/v1", model: "local" },
    prompt: "hello",
    timeoutMs: 1000,
    maxAttempts: 1,
    signalWithTimeout: (signal) => ({ signal, clear() {} }),
    fetchImpl: async (_url, options) => {
      headers = options.headers;
      return { ok: false, status: 429 };
    },
    recordUsage: async () => {}
  }), (error) => error.status === 429 && /HTTP 429/.test(error.message));
  assert.equal(Object.hasOwn(headers, "Authorization"), false);
});

test("a valid response arriving after cancellation is retained without reaching success callbacks", async () => {
  const controller = new AbortController();
  const writes = [], settlements = [], success = [];
  const request = executeModelRequest({
    config: { baseUrl: "https://model.test", model: "late-model", provider: "fixture" },
    prompt: "produce durable text", operation: "late_generation", maxTokens: 100,
    timeoutMs: 1000, maxAttempts: 1,
    context: {
      signal: controller.signal,
      modelCallBudget: {
        reserve: async () => ({ ok: true, reservationId: "reservation-late" }),
        settle: async detail => { settlements.push(detail); return { ok: true }; }
      },
      lateModelArtifactStore: { write: async (value, options) => {
        writes.push({ value, options }); return { ok: true, retained: true };
      } }
    },
    signalWithTimeout: signal => ({ signal, timedOut: () => false, clear() {} }),
    fetchImpl: async () => {
      controller.abort(Object.assign(new Error("operator cancelled"), { name: "AbortError" }));
      return { ok: true, json: async () => ({ text: "late but valid", usage: { total_tokens: 7 } }) };
    },
    parseResponse: payload => payload.text,
    beforeSuccessSettlement: async () => success.push("published"),
    tracePrompt: async () => {}, traceResponse: async () => {}, recordUsage: async () => {}
  });
  await assert.rejects(request, error => error.name === "AbortError" && error.lateResultRetention?.retained === true);
  assert.equal(success.length, 0);
  assert.deepEqual(settlements, [{ reservationId: "reservation-late", status: "uncertain" }]);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].value.value, "late but valid");
  assert.equal(writes[0].options.artifactKind, "model-response");
  assert.equal(writes[0].options.reservationId, "reservation-late");
  assert.match(writes[0].options.requestKey, /^[a-f0-9]{64}$/u);
  assert.equal(writes[0].options.budgetRequestRevision, writes[0].options.requestKey);
});

test("a transport result arriving after its request timeout is retained even when the parent remains active", async () => {
  const timeout = new AbortController();
  const writes = [];
  await assert.rejects(executeModelRequest({
    config: { baseUrl: "https://model.test", model: "m" }, prompt: "evidence", maxTokens: 100,
    timeoutMs: 1000, maxAttempts: 1,
    context: {
      modelCallBudget: {
        reserve: async () => ({ ok: true, reservationId: "reservation-timeout" }),
        settle: async input => ({ ok: true, ...input })
      },
      lateModelArtifactStore: { write: async (...args) => { writes.push(args); return { ok: true }; } }
    },
    signalWithTimeout: () => ({ signal: timeout.signal, timedOut: () => true, clear: () => {} }),
    fetchImpl: async () => {
      timeout.abort(new DOMException("request timeout", "AbortError"));
      return { ok: true, json: async () => ({ text: "late timeout body", usage: { total_tokens: 9 } }) };
    },
    parseResponse: payload => payload.text,
    tracePrompt: async () => {}, traceResponse: async () => {}, recordUsage: async () => {}
  }), error => error.code === "MODEL_REQUEST_TIMEOUT" && error.cause?.name === "AbortError"
    && error.cause.message === "request timeout");
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0].value, "late timeout body");
});

test("durable late retention owns uncertain settlement without a stale lease write", async () => {
  const controller = new AbortController();
  let staleSettlements = 0;
  const request = executeModelRequest({
    config: { baseUrl: "https://model.test", model: "m" }, prompt: "evidence", maxTokens: 100,
    timeoutMs: 1000, maxAttempts: 1,
    context: {
      signal: controller.signal,
      modelCallBudget: {
        reserve: async () => ({ ok: true, reservationId: "reservation-durable" }),
        settle: async () => { staleSettlements += 1; return { ok: false }; }
      },
      lateModelArtifactStore: { write: async () => ({ ok: true, retained: true,
        budgetSettlement: { reservationId: "reservation-durable", status: "uncertain", duplicate: false } }) }
    },
    signalWithTimeout: signal => ({ signal, timedOut: () => false, clear() {} }),
    fetchImpl: async () => {
      controller.abort(new DOMException("lease replaced", "AbortError"));
      return { ok: true, json: async () => ({ text: "retained", usage: {} }) };
    },
    parseResponse: payload => payload.text,
    tracePrompt: async () => {}, traceResponse: async () => {}, recordUsage: async () => {}
  });
  await assert.rejects(request, error => error.budgetSettlement?.status === "uncertain");
  assert.equal(staleSettlements, 0);
});

test("late response retention retries a transient store outage without repeating the model call", async () => {
  const controller = new AbortController();
  let fetches = 0, writes = 0, staleSettlements = 0;
  const request = executeModelRequest({
    config: { baseUrl: "https://model.test", model: "m" }, prompt: "evidence", maxTokens: 100,
    timeoutMs: 1000, maxAttempts: 1,
    lateResultRetentionRetryPolicy: { maxAttempts: 2, baseDelayMs: 0, maxDelayMs: 0, backoff: "fixed" },
    context: {
      signal: controller.signal,
      modelCallBudget: {
        reserve: async () => ({ ok: true, reservationId: "reservation-retry" }),
        settle: async () => { staleSettlements += 1; return { ok: false }; }
      },
      lateModelArtifactStore: { write: async () => {
        writes += 1;
        return writes === 1
          ? { ok: false, error: "database unavailable", code: "RADAR_LATE_ARTIFACT_UNAVAILABLE", retryable: true }
          : { ok: true, retained: true,
            budgetSettlement: { reservationId: "reservation-retry", status: "uncertain", duplicate: false } };
      } }
    },
    signalWithTimeout: signal => ({ signal, timedOut: () => false, clear() {} }),
    fetchImpl: async () => {
      fetches += 1;
      controller.abort(new DOMException("lease replaced", "AbortError"));
      return { ok: true, json: async () => ({ text: "retained after retry", usage: {} }) };
    },
    parseResponse: payload => payload.text,
    tracePrompt: async () => {}, traceResponse: async () => {}, recordUsage: async () => {}
  });

  await assert.rejects(request, error => error.name === "AbortError"
    && error.lateResultRetention?.retained === true
    && error.budgetSettlement?.status === "uncertain");
  assert.equal(fetches, 1);
  assert.equal(writes, 2);
  assert.equal(staleSettlements, 0);
});

test("late response retention does not retry a permanent identity conflict", async () => {
  const controller = new AbortController();
  let writes = 0;
  const request = executeModelRequest({
    config: { baseUrl: "https://model.test", model: "m" }, prompt: "evidence", maxTokens: 100,
    timeoutMs: 1000, maxAttempts: 1,
    lateResultRetentionRetryPolicy: { maxAttempts: 3, baseDelayMs: 0, maxDelayMs: 0, backoff: "fixed" },
    context: {
      signal: controller.signal,
      modelCallBudget: {
        reserve: async () => ({ ok: true, reservationId: "reservation-conflict" }),
        settle: async input => ({ ok: true, ...input })
      },
      lateModelArtifactStore: { write: async () => {
        writes += 1;
        return { ok: false, error: "identity conflict", code: "RADAR_LATE_ARTIFACT_IDENTITY_CONFLICT", retryable: false };
      } }
    },
    signalWithTimeout: signal => ({ signal, timedOut: () => false, clear() {} }),
    fetchImpl: async () => {
      controller.abort(new DOMException("lease replaced", "AbortError"));
      return { ok: true, json: async () => ({ text: "must remain isolated", usage: {} }) };
    },
    parseResponse: payload => payload.text,
    tracePrompt: async () => {}, traceResponse: async () => {}, recordUsage: async () => {}
  });

  await assert.rejects(request, error => error.name === "AbortError"
    && error.lateResultRetention?.ok === false);
  assert.equal(writes, 1);
});

test("successful response survives failed settlement, tracing, timing and usage without paid retry", async () => {
  let fetches = 0, reservations = 0;
  const offline = () => { throw new Error("observer offline"); };
  const result = await executeModelRequest({
    config: { baseUrl: "https://model.test", model: "m" }, prompt: "evidence", maxTokens: 100,
    timeoutMs: 1000, maxAttempts: 3, retryDelayMs: 0,
    context: { timingCollector: offline, modelCallBudget: {
      reserve: async () => { reservations++; return { ok: true, reservationId: "original" }; },
      settle: offline
    } },
    tracePrompt: offline, traceResponse: offline, recordUsage: offline,
    fetchImpl: async () => { fetches++; return { ok: true, json: async () => ({ text: "valid body", usage: { total_tokens: 7 } }) }; },
    parseResponse: payload => payload.text
  });
  assert.equal(result.value, "valid body");
  assert.equal(fetches, 1); assert.equal(reservations, 1);
  assert.equal(result.budgetSettlement.ok, false);
  assert.deepEqual(result.modelCallWarnings.map(warning => warning.code), [
    "MODEL_PROMPT_TRACE_FAILED", "MODEL_BUDGET_SETTLEMENT_UNCONFIRMED", "MODEL_TIMING_RECORD_FAILED",
    "MODEL_RESPONSE_TRACE_FAILED", "MODEL_USAGE_RECORD_FAILED"
  ]);
});

test("parse failures retain retry semantics even when synchronous audit callbacks fail", async () => {
  let fetches = 0;
  const result = await executeModelRequest({
    config: { baseUrl: "https://model.test", model: "m" }, prompt: "evidence",
    timeoutMs: 1000, maxAttempts: 2, retryDelayMs: 0,
    appendAuditEvent: () => { throw new Error("audit offline"); },
    tracePrompt: async () => {}, traceResponse: async () => {}, recordUsage: async () => {},
    fetchImpl: async () => { fetches++; return { ok: true, json: async () => ({ text: fetches === 1 ? "broken" : '{"body":"valid"}' }) }; },
    parseResponse: payload => JSON.parse(payload.text)
  });
  assert.equal(fetches, 2); assert.deepEqual(result.value, { body: "valid" });
});

test("uncertain settlement failure cannot replace a non-retryable transport error", async () => {
  let fetches = 0;
  await assert.rejects(executeModelRequest({
    config: { baseUrl: "https://model.test", model: "m" }, prompt: "evidence", maxTokens: 100,
    timeoutMs: 1000, maxAttempts: 2, retryDelayMs: 0,
    tracePrompt: async () => {},
    context: { modelCallBudget: {
      reserve: async () => ({ ok: true, reservationId: "original" }),
      settle: async () => { throw new Error("ledger unavailable"); }
    } },
    fetchImpl: async () => { fetches++; return { ok: false, status: 401 }; }
  }), error => error.status === 401);
  assert.equal(fetches, 1);
});

test("model request confirms a reusable result before successful budget settlement", async () => {
  const events = [];
  const result = await executeModelRequest({
    config: { baseUrl: "https://model.test", model: "m" }, prompt: "evidence", maxTokens: 100,
    timeoutMs: 1000, maxAttempts: 1,
    context: { modelCallBudget: {
      reserve: async () => { events.push("reserve"); return { ok: true, reservationId: "r1" }; },
      settle: async ({ status }) => { events.push(`settle:${status}`); return { ok: true }; }
    } },
    fetchImpl: async () => { events.push("fetch"); return { ok: true, json: async () => ({ text: "valid" }) }; },
    parseResponse: payload => payload.text,
    beforeSuccessSettlement: async ({ value }) => { events.push(`checkpoint:${value}`); },
    tracePrompt: async () => {}, traceResponse: async () => {}, recordUsage: async () => {}
  });
  assert.equal(result.value, "valid");
  assert.deepEqual(events, ["reserve", "fetch", "checkpoint:valid", "settle:succeeded"]);
});

test("unconfirmed reusable result stays visible with uncertain budget and no paid retry when requested", async () => {
  const events = [];
  const result = await executeModelRequest({
    config: { baseUrl: "https://model.test", model: "m" }, prompt: "evidence", maxTokens: 100,
    timeoutMs: 1000, maxAttempts: 2, retryDelayMs: 0,
    context: { modelCallBudget: {
      reserve: async () => { events.push("reserve"); return { ok: true, reservationId: "r1" }; },
      settle: async ({ status }) => { events.push(`settle:${status}`); return { ok: true }; }
    } },
    fetchImpl: async () => { events.push("fetch"); return { ok: true, json: async () => ({ text: "valid" }) }; },
    parseResponse: payload => payload.text,
    beforeSuccessSettlement: async () => {
      events.push("checkpoint");
      throw Object.assign(new Error("storage offline"), { code: "RESULT_CHECKPOINT_UNCONFIRMED" });
    },
    preserveResultOnConfirmationFailure: true,
    tracePrompt: async () => {}, traceResponse: async () => {}, recordUsage: async () => {}
  });
  assert.equal(result.value, "valid");
  assert.deepEqual(events, ["reserve", "fetch", "checkpoint", "settle:uncertain"]);
  assert.equal(result.modelCallWarnings[0].code, "RESULT_CHECKPOINT_UNCONFIRMED");
});

test("lost checkpoint ownership isolates the paid response and uses its durable uncertain settlement", async () => {
  const events = [];
  const result = await executeModelRequest({
    config: { baseUrl: "https://model.test", model: "m" }, prompt: "evidence", maxTokens: 100,
    timeoutMs: 1000, maxAttempts: 1,
    context: {
      modelCallBudget: {
        reserve: async () => ({ ok: true, reservationId: "candidate-reservation" }),
        settle: async () => { events.push("stale-settlement"); return { ok: false }; }
      },
      lateModelArtifactStore: { write: async () => assert.fail("custom checkpoint retention is used") }
    },
    fetchImpl: async () => ({ ok: true, json: async () => ({ text: "valid", usage: { total_tokens: 8 } }) }),
    parseResponse: payload => payload.text,
    retainLateResult: async detail => {
      events.push(`late:${detail.value}`);
      return { ok: true, retained: true,
        budgetSettlement: { reservationId: detail.reservationId, status: "uncertain", duplicate: false } };
    },
    beforeSuccessSettlement: async () => { throw new Error("candidate lease expired"); },
    preserveResultOnConfirmationFailure: true,
    tracePrompt: async () => {}, traceResponse: async () => {}, recordUsage: async () => {}
  });
  assert.equal(result.value, "valid");
  assert.equal(result.lateResultRetention.retained, true);
  assert.equal(result.budgetSettlement.status, "uncertain");
  assert.deepEqual(events, ["late:valid"]);
});

test("unconfirmed reusable result fails closed without retry when the caller requires persistence", async () => {
  const events = [];
  await assert.rejects(executeModelRequest({
    config: { baseUrl: "https://model.test", model: "m" }, prompt: "evidence", maxTokens: 100,
    timeoutMs: 1000, maxAttempts: 2, retryDelayMs: 0,
    context: { modelCallBudget: {
      reserve: async () => { events.push("reserve"); return { ok: true, reservationId: "r1" }; },
      settle: async ({ status }) => { events.push(`settle:${status}`); return { ok: true }; }
    } },
    fetchImpl: async () => { events.push("fetch"); return { ok: true, json: async () => ({ text: "valid" }) }; },
    parseResponse: payload => payload.text,
    beforeSuccessSettlement: async () => {
      events.push("checkpoint");
      throw new Error("storage offline");
    },
    tracePrompt: async () => {}, traceResponse: async () => {}, recordUsage: async () => {}
  }), /storage offline/);
  assert.deepEqual(events, ["reserve", "fetch", "checkpoint", "settle:uncertain"]);
});
