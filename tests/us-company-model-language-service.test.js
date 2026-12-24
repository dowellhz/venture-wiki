"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const language = require("../ai/model-language-service.js");

function createService(events, overrides = {}) {
  return language.createModelLanguageService({
    appendAuditEvent: async (type, detail) => events.push({ type, detail }),
    signalWithTimeout: () => ({ signal: undefined, clear: () => events.push({ type: "clear" }) }),
    isAbortError: (error) => error?.name === "AbortError",
    modelRequestUrl: () => "https://model.test/chat",
    parseJsonObject: JSON.parse,
    traceModelPrompt: async () => events.push({ type: "prompt" }),
    traceModelResponse: async () => events.push({ type: "response" }),
    normalizeFieldText: (value) => String(value).trim(),
    fetchImpl: overrides.fetchImpl || ((...args) => global.fetch(...args)),
    ...overrides
  });
}

test("US company language helpers classify text and build prompts", () => {
  assert.equal(language.detectLanguageProfile("").language, "mixed");
  assert.equal(language.detectLanguageProfile("中文".repeat(300)).language, "chinese");
  const english = "enterprise software ".repeat(100);
  assert.equal(language.detectLanguageProfile(english).language, "english");
  assert.equal(language.shouldTranslateToChinese(language.detectLanguageProfile(english)), true);
  assert.equal(language.shouldTranslateToChinese({ asciiLetters: 1, englishRatio: 1, chineseRatio: 0 }), false);
  assert.equal(language.shouldTranslateGeneratedCompanyText("short"), false);
  assert.equal(language.shouldTranslateGeneratedCompanyText(english), true);
  assert.match(language.buildTranslationMessages({ material: { companyName: "Acme", title: "memo" }, text: "body" })[1].content, /Acme/);
  assert.match(language.buildGeneratedFieldTranslationMessages({ fieldName: "CEO", material: {}, text: "body" })[1].content, /未指定/);
  assert.match(language.buildTranslationMessages({ text: "body" })[0].content, /保持 AI Agent/);
});

test("US company source and field translations return successful model output", async () => {
  const previousFetch = global.fetch;
  const events = [];
  let call = 0;
  global.fetch = async () => ({
    ok: true,
    json: async () => ({
      choices: [{ message: { content: call++ === 0
        ? JSON.stringify({ sourceLanguage: "english", translatedText: "中文资料 ⟦EW_CITATION_0_S1⟧" })
        : JSON.stringify({ translatedText: "中文字段 ⟦EW_CITATION_0_R2⟧" }) } }],
      usage: { prompt_tokens: 2, completion_tokens: 1 }
    })
  });
  try {
    const service = createService(events);
    const english = `${"Acme builds enterprise software products for customers. ".repeat(40)}[S1]`;
    const source = await service.translateModelInputToChineseIfNeeded({
      material: { title: "memo", companyName: "Acme" }, modelInput: english,
      context: { reportProgress: (event) => events.push({ type: "progress", event }) },
      config: { provider: "deepseek", model: "model" }, apiKey: "key"
    });
    assert.equal(source.text, "中文资料 [S1]");
    assert.equal(source.translated, true);
    assert.equal(await service.translateGeneratedCompanyTextIfNeeded({
      text: `${"Acme builds enterprise software products for customers. ".repeat(4)}[R2]`, fieldName: "商业模式", title: "Acme", material: { title: "memo" },
      config: { model: "model" }, apiKey: "key"
    }), "中文字段 [R2]");
    assert.equal(events.some(({ type }) => type === "model.source_translation.success"), true);
    assert.equal(events.some(({ type }) => type === "model.field_translation.success"), true);
  } finally {
    global.fetch = previousFetch;
  }
});

test("US company translation falls back when the model drops protected citations", async () => {
  const previousFetch = global.fetch;
  const events = [];
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: JSON.stringify({ translatedText: "中文但没有引用" }) } }] })
  });
  const original = `${"Acme builds enterprise software products. ".repeat(40)}[S1]`;
  try {
    const result = await createService(events).translateModelInputToChineseIfNeeded({
      modelInput: original,
      config: { model: "model" },
      apiKey: "key"
    });
    assert.equal(result.text, original);
    assert.equal(result.translated, false);
    assert.equal(events.some(({ type, detail }) => type === "model.source_translation.fallback" && /changed source citations/.test(detail.reason)), true);
  } finally {
    global.fetch = previousFetch;
  }
});

test("US company translation falls back when the model drops protected terminology", async () => {
  const previousFetch = global.fetch;
  const events = [];
  global.fetch = async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: JSON.stringify({ translatedText: "中文但没有术语" }) } }] })
  });
  const original = `${"Acme builds enterprise software products. ".repeat(40)}AI Agent`;
  try {
    const result = await createService(events).translateModelInputToChineseIfNeeded({
      modelInput: original,
      config: { model: "model" },
      apiKey: "key"
    });
    assert.equal(result.text, original);
    assert.equal(result.translated, false);
    assert.equal(events.some(({ type, detail }) => (
      type === "model.source_translation.fallback"
      && /changed protected terminology: AI Agent/.test(detail.reason)
    )), true);
  } finally {
    global.fetch = previousFetch;
  }
});

test("US company translations skip, fall back and preserve caller cancellation", async () => {
  const events = [];
  const service = createService(events);
  assert.equal((await service.translateModelInputToChineseIfNeeded({ modelInput: "中文资料".repeat(100) })).translated, false);
  assert.equal(await service.translateGeneratedCompanyTextIfNeeded({ text: "中文字段" }), "中文字段");
  const previousFetch = global.fetch;
  const english = "Acme builds enterprise software products. ".repeat(40);
  try {
    global.fetch = async () => ({ ok: false, status: 503 });
    assert.equal((await service.translateModelInputToChineseIfNeeded({ modelInput: english, config: { model: "m" } })).text, english);
    assert.equal(await service.translateGeneratedCompanyTextIfNeeded({ text: english, config: { model: "m" } }), english.trim());
    const abort = Object.assign(new Error("stop"), { name: "AbortError" });
    global.fetch = async () => { throw abort; };
    await assert.rejects(service.translateModelInputToChineseIfNeeded({
      modelInput: english, context: { signal: { aborted: true } }, config: { model: "m" }
    }), (error) => error === abort);
  } finally {
    global.fetch = previousFetch;
  }
});
