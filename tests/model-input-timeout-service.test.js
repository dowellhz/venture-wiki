"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildModelInputWithTimeout } = require("../ai/model-input-timeout-service.js");

test("model input timeout service returns successful RAG input without fallback", async () => {
  const audits = [];
  const result = await buildModelInputWithTimeout({ title: "Acme", text: "source" }, {}, {
    buildModelInput: async (_material, context) => {
      assert.equal(context.signal.aborted, false);
      return "rag input";
    },
    appendAuditEvent: async (type) => audits.push(type),
    normalizeInput: () => "fallback"
  });

  assert.equal(result, "rag input");
  assert.deepEqual(audits, []);
});

test("model input timeout service rethrows when caller signal is aborted", async () => {
  const error = new Error("caller aborted");
  const audits = [];
  await assert.rejects(buildModelInputWithTimeout({ title: "Acme" }, {
    signal: { aborted: true, reason: error }
  }, {
    buildModelInput: async () => { throw error; },
    appendAuditEvent: async (type) => audits.push(type),
    normalizeInput: () => "fallback"
  }), (received) => received === error);
  assert.deepEqual(audits, []);
});

test("model input timeout service uses injected audit recorder on fallback", async () => {
  const events = [];
  const progress = [];
  const result = await buildModelInputWithTimeout({ companyName: "Acme", text: " raw " }, {
    reportProgress: (event) => progress.push(event)
  }, {
    buildModelInput: async () => { throw new Error("rag failed"); },
    audit: { record: async (type, detail) => events.push({ type, detail }) },
    normalizeInput: (text) => text.trim()
  });

  assert.equal(result, "raw");
  assert.equal(events[0].type, "rag.model_input.fallback");
  assert.equal(events[0].detail.companyName, "Acme");
  assert.equal(progress[0].stage, "rag-fallback");
});


test("RAG timeout aborts work and isolates late metadata while preserving fallback through observer failures", async () => {
  let finish, signal;
  const material = { text: " original ", rag: { enabled: false } };
  const context = { companyGenerationBudget: { remainingMs: () => 5 },
    reportProgress: async () => { throw new Error("progress offline"); } };
  const result = await buildModelInputWithTimeout(material, context, {
    buildModelInput: (working, options) => {
      signal = options.signal;
      return new Promise(resolve => { finish = () => { working.rag.enabled = true; resolve("late input"); }; });
    },
    audit: { record: () => { throw new Error("audit offline"); } }, normalizeInput: value => value.trim()
  });
  assert.equal(result, "original"); assert.equal(signal.aborted, true);
  finish(); await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(material.rag, { enabled: false });
  assert.deepEqual(context.modelCallWarnings.map(w => w.code), ["RAG_INPUT_AUDIT_FAILED", "RAG_INPUT_PROGRESS_FAILED"]);
});

test("parent cancellation rejects promptly even when RAG ignores its signal", async () => {
  const parent = new AbortController(); const reason = new Error("cancelled by caller");
  let signal;
  const pending = buildModelInputWithTimeout({ text: "body" }, { signal: parent.signal }, {
    buildModelInput: async (_material, options) => { signal = options.signal; parent.abort(reason); return new Promise(() => {}); },
    normalizeInput: () => assert.fail("caller cancellation must not return fallback")
  });
  await assert.rejects(pending, error => error === reason);
  assert.equal(signal.aborted, true);
});

test("successful RAG input commits its material metadata", async () => {
  const material = { text: "body", rag: { enabled: false } };
  const result = await buildModelInputWithTimeout(material, {}, {
    buildModelInput: async working => { working.rag.enabled = true; return "retrieved"; }, normalizeInput: () => "fallback"
  });
  assert.equal(result, "retrieved"); assert.equal(material.rag.enabled, true);
});

test("RAG transfers only new material warnings into the analysis result context", async () => {
  const original = { code: "original" };
  const material = { text: "body", modelCheckpointWarnings: [original] };
  const context = { modelCallWarnings: [{ ...original }] };
  await buildModelInputWithTimeout(material, context, {
    buildModelInput: async working => { working.modelCheckpointWarnings.push({ code: "settlement" }); return "input"; },
    normalizeInput: text => text
  });
  assert.deepEqual(context.modelCallWarnings.map(w => w.code), ["original", "settlement"]);
});

test("RAG failure retains observed warnings but late warnings cannot mutate returned analysis", async () => {
  let late;
  const context = { companyGenerationBudget: { remainingMs: () => 5 } };
  const material = { text: "body" };
  await buildModelInputWithTimeout(material, context, {
    buildModelInput: working => {
      working.modelCheckpointWarnings = [{ code: "settlement", detail: { message: "original" } }];
      return new Promise(resolve => { late = () => {
        working.modelCheckpointWarnings[0].detail.message = "late change";
        working.modelCheckpointWarnings.push({ code: "late" }); resolve("late");
      }; });
    }, normalizeInput: text => text
  });
  late(); await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(context.modelCallWarnings, [{ code: "settlement", detail: { message: "original" } }]);
  assert.equal(material.modelCheckpointWarnings, undefined);
});
