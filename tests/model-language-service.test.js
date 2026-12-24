"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createModelLanguageService,
  buildTranslationMessages,
  detectLanguageProfile,
  shouldTranslateToChinese,
  buildGeneratedFieldTranslationMessages,
  shouldTranslateGeneratedCompanyText
} = require("../ai/model-language-service.js");

function createService(overrides = {}) {
  return createModelLanguageService({
    appendAuditEvent: async () => {},
    signalWithTimeout: () => ({ signal: undefined, clear: () => {} }),
    isAbortError: (error) => error?.name === "AbortError",
    modelRequestUrl: () => "https://model.example/chat/completions",
    parseJsonObject: JSON.parse,
    ...overrides
  });
}

test("language profile classifies empty mixed Chinese and English text", () => {
  assert.deepEqual(detectLanguageProfile(""), {
    asciiLetters: 0,
    chineseChars: 0,
    meaningfulChars: 0,
    englishRatio: 0,
    chineseRatio: 0,
    language: "mixed"
  });
  assert.equal(detectLanguageProfile("中文资料".repeat(100)).language, "chinese");
  assert.equal(detectLanguageProfile("English material ".repeat(100)).language, "english");
  assert.equal(shouldTranslateToChinese({ asciiLetters: 10, englishRatio: 1, chineseRatio: 0 }), false);
  assert.equal(shouldTranslateGeneratedCompanyText("short English"), false);
});

test("translation message builders preserve material identity and cap structure", () => {
  const sourceMessages = buildTranslationMessages({ material: { companyName: "Acme", title: "memo.pdf" }, text: "body" });
  const fieldMessages = buildGeneratedFieldTranslationMessages({
    text: "field body", fieldName: "商业模式", title: "Acme", material: { title: "memo.pdf" }
  });
  assert.match(sourceMessages[1].content, /指定公司名称：Acme/);
  assert.match(sourceMessages[1].content, /文件名：memo\.pdf/);
  assert.match(fieldMessages[1].content, /字段：商业模式/);
  assert.match(fieldMessages[1].content, /field body/);
  assert.match(sourceMessages[0].content, /保持 AI Agent/);
  assert.match(fieldMessages[0].content, /保持 AI Agent/);
});

test("source and field translation restore protected technical terminology", async () => {
  const previousFetch = global.fetch;
  const requests = [];
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    requests.push(body);
    const user = body.messages.find((message) => message.role === "user")?.content || "";
    const placeholders = user.match(/⟦EW_TERM_\d+⟧/g) || [];
    return {
      ok: true,
      json: async () => ({
        choices: [{
          message: {
            content: JSON.stringify({
              translatedText: `公司提供${placeholders.join("和")}平台。`
            })
          }
        }]
      })
    };
  };
  const service = createService();
  const english = `${"Acme builds enterprise software for global customers. ".repeat(30)}AI Agent and RAG.`;
  try {
    const source = await service.translateModelInputToChineseIfNeeded({
      modelInput: english,
      config: { model: "m" },
      apiKey: "key"
    });
    const field = await service.translateGeneratedCompanyTextIfNeeded({
      text: `${"Acme builds enterprise software. ".repeat(4)}AI Agent and SaaS.`,
      fieldName: "核心业务",
      config: { model: "m" },
      apiKey: "key"
    });

    assert.equal(source.text, "公司提供AI Agent和RAG平台。");
    assert.equal(field, "公司提供AI Agent和SaaS平台。");
    assert.equal(requests.every((request) => /⟦EW_TERM_\d+⟧/.test(request.messages[1].content)), true);
    assert.equal(requests.every((request) => !/AI Agent/.test(request.messages[1].content)), true);
  } finally {
    global.fetch = previousFetch;
  }
});

test("source translation skips Chinese input without allocating request resources", async () => {
  let allocated = 0;
  const service = createService({ signalWithTimeout: () => { allocated += 1; return { clear: () => {} }; } });
  const result = await service.translateModelInputToChineseIfNeeded({ modelInput: "这是一份中文公司资料。".repeat(100) });
  assert.equal(result.translated, false);
  assert.equal(result.detectedLanguage, "chinese");
  assert.equal(allocated, 0);
});

test("source translation falls back on HTTP and empty model output", async () => {
  const previousFetch = global.fetch;
  const audits = [];
  const progress = [];
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    if (calls === 1) return { ok: false, status: 503 };
    return { ok: true, json: async () => ({ choices: [{ message: { content: "{}" } }] }) };
  };
  const service = createService({ appendAuditEvent: async (type, detail) => audits.push({ type, detail }) });
  const english = "Acme develops enterprise software products for global customers. ".repeat(30);
  try {
    const first = await service.translateModelInputToChineseIfNeeded({
      material: { title: "memo", companyName: "Acme" }, modelInput: english,
      context: { reportProgress: (event) => progress.push(event) }, config: { model: "m" }, apiKey: "key"
    });
    const second = await service.translateModelInputToChineseIfNeeded({
      material: { title: "memo", companyName: "Acme" }, modelInput: english,
      context: {}, config: { model: "m" }, apiKey: "key"
    });
    assert.equal(first.text, english);
    assert.equal(second.translated, false);
    assert.equal(progress.some((event) => event.status === "warn"), true);
    assert.equal(audits.filter((event) => event.type === "model.source_translation.fallback").length, 2);
  } finally {
    global.fetch = previousFetch;
  }
});

test("source translation propagates caller abort errors", async () => {
  const previousFetch = global.fetch;
  const abortError = Object.assign(new Error("aborted"), { name: "AbortError" });
  global.fetch = async () => { throw abortError; };
  const service = createService();
  const english = "Acme develops enterprise software products for global customers. ".repeat(30);
  try {
    await assert.rejects(service.translateModelInputToChineseIfNeeded({
      modelInput: english,
      context: { signal: { aborted: true } },
      config: { model: "m" },
      apiKey: "key"
    }), (error) => error === abortError);
  } finally {
    global.fetch = previousFetch;
  }
});

test("source translation timeout remains active while reading a slow response body", async () => {
  let bodyAborted = false;
  const english = "Acme develops enterprise software products for global customers. ".repeat(30);
  const service = createService({
    fetchImpl: async (_url, options) => ({
      ok: true,
      json: async () => new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => {
          bodyAborted = true;
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        }, { once: true });
      })
    }),
    signalWithTimeout: (_parent, timeoutMs) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 5));
      return {
        signal: controller.signal,
        clear: () => clearTimeout(timer)
      };
    }
  });

  const result = await service.translateModelInputToChineseIfNeeded({
    modelInput: english,
    config: { model: "m" },
    apiKey: "key"
  });

  assert.equal(bodyAborted, true);
  assert.equal(result.translated, false);
  assert.equal(result.text, english);
});

test("generated field translation skips empty Chinese and falls back after failure", async () => {
  const previousFetch = global.fetch;
  global.fetch = async () => { throw new Error("network down"); };
  const audits = [];
  const service = createService({ appendAuditEvent: async (type) => audits.push(type) });
  const english = "Acme provides enterprise software and generates revenue from subscriptions. ".repeat(3);
  try {
    assert.equal(await service.translateGeneratedCompanyTextIfNeeded({ text: "" }), "");
    assert.equal(await service.translateGeneratedCompanyTextIfNeeded({ text: "中文商业模式" }), "中文商业模式");
    assert.equal(
      await service.translateGeneratedCompanyTextIfNeeded({ text: "公司提供 AI 代理平台和智能副驾驶产品。" }),
      "公司提供 AI Agent平台和AI Copilot产品。"
    );
    assert.equal(await service.translateGeneratedCompanyTextIfNeeded({ text: english, fieldName: "商业模式", config: { model: "m" } }), english.trim());
    assert.equal(audits.includes("model.field_translation.fallback"), true);
  } finally {
    global.fetch = previousFetch;
  }
});

test("source and field translation retain Chinese output when success audits and progress fail", async () => {
  let calls = 0;
  const service = createService({
    appendAuditEvent: type => {
      if (type.endsWith("translation.success")) throw new Error("audit unavailable");
      return Promise.resolve();
    },
    fetchImpl: async () => { calls++; return { ok: true, json: async () => ({
      choices: [{ message: { content: JSON.stringify({ translatedText: "公司提供可靠的企业服务。", text: "公司提供可靠的企业服务。" }) } }]
    }) }; }
  });
  const context = { reportProgress: async () => { throw new Error("progress unavailable"); } };
  const source = await service.translateModelInputToChineseIfNeeded({
    modelInput: "Company provides enterprise services. ".repeat(80), context, config: { model: "m" }
  });
  const field = await service.translateGeneratedCompanyTextIfNeeded({
    text: "Company provides enterprise services. ".repeat(10), fieldName: "核心业务", context, config: { model: "m" }
  });
  assert.equal(source.translated, true);
  assert.equal(source.text, "公司提供可靠的企业服务。");
  assert.equal(field, "公司提供可靠的企业服务。");
  assert.equal(calls, 2);
  assert.equal(context.modelCallWarnings.filter(w => w.code === "COMPANY_ANALYSIS_AUDIT_FAILED").length, 2);
  assert(context.modelCallWarnings.some(w => w.code === "COMPANY_ANALYSIS_PROGRESS_FAILED"));
});
