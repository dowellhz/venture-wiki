"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createLegalModelAnswerer, buildUserPrompt, buildRewriteUserPrompt, modelRequestUrl } = require("../legal-document/legal-model-answerer.js");

test("legal model answerer calls configured chat completions endpoint", async () => {
  const auditEvents = [];
  const answerer = createLegalModelAnswerer({
    getModelConfig: () => ({
      provider: "deepseek",
      model: "deepseek-chat",
      baseUrl: "https://model.example/v1",
      apiKey: "secret"
    }),
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    fetchImpl: async (url, options) => {
      assert.equal(url, "https://model.example/v1/chat/completions");
      assert.equal(options.headers.Authorization, "Bearer secret");
      const body = JSON.parse(options.body);
      assert.equal(body.response_format.type, "json_object");
      assert.equal(body.messages[1].role, "user");
      return {
        ok: true,
        json: async () => ({
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          choices: [{ message: { content: JSON.stringify({ answer: "可以引用。", citations: [] }) } }]
        })
      };
    }
  });

  const result = await answerer.answer({
    question: "能否转让？",
    contexts: [{ id: "chunk_1", citationId: "L1", fileId: "file_1", text: "不得转让", quote: "不得转让" }],
    instructions: "只根据 contexts 回答"
  });

  assert.equal(answerer.isAvailable(), true);
  assert.equal(result.answer, "可以引用。");
  assert.equal(auditEvents[0].type, "model.token_usage");
  assert.equal(auditEvents[0].detail.operation, "legal_document_answer");
});

test("legal model answerer reports unavailable without api key", () => {
  const answerer = createLegalModelAnswerer({
    getModelConfig: () => ({ model: "deepseek-chat" })
  });

  assert.equal(answerer.isAvailable(), false);
});

test("legal model answerer rewrites legal questions through json model", async () => {
  const auditEvents = [];
  const answerer = createLegalModelAnswerer({
    getModelConfig: () => ({
      provider: "deepseek",
      model: "deepseek-chat",
      baseUrl: "https://model.example/v1",
      apiKey: "secret"
    }),
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    fetchImpl: async (url, options) => {
      assert.equal(url, "https://model.example/v1/chat/completions");
      const body = JSON.parse(options.body);
      assert.equal(body.temperature, 0);
      assert.match(body.messages[0].content, /法律检索查询改写助手/);
      assert.match(body.messages[1].content, /中国法律 1 个，美国法律 2 个/);
      return {
        ok: true,
        json: async () => ({
          usage: { total_tokens: 9 },
          choices: [{ message: { content: JSON.stringify({ rewrittenQuestion: "合同权益转让是否需要书面同意" }) } }]
        })
      };
    }
  });

  const result = await answerer.rewriteQuestion({
    question: "能转吗？",
    jurisdictions: { cn: 1, us: 2 }
  });

  assert.equal(result.rewrittenQuestion, "合同权益转让是否需要书面同意");
  assert.equal(auditEvents[0].detail.operation, "legal_query_rewrite");
});

test("legal model answerer performs structured answer review", async () => {
  const answerer = createLegalModelAnswerer({
    getModelConfig: () => ({ model: "deepseek-chat", baseUrl: "https://model.example/v1", apiKey: "secret" }),
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(body.temperature, 0);
      assert.match(body.messages[0].content, /质量审校员/);
      assert.match(body.messages[1].content, /候选回答/);
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content: JSON.stringify({
          pass: false,
          issues: ["未区分管辖与申报"],
          answer: "修订回答。[L1]",
          citations: [{ id: "L1", chunkId: "chunk_1" }]
        }) } }] })
      };
    }
  });

  const result = await answerer.reviewAnswer({
    question: "是否需要申报？",
    answer: "需要申报。",
    citations: [],
    contexts: [{ id: "chunk_1", citationId: "L1" }],
    instructions: "你是独立的法律回答质量审校员。"
  });

  assert.equal(result.pass, false);
  assert.equal(result.issues.length, 1);
});

test("legal model answerer formats context prompt and endpoint", () => {
  assert.match(buildUserPrompt({
    question: "问题",
    history: [{ role: "user", content: "前一个问题" }],
    contexts: [{ id: "chunk_1", citationId: "L1", fileId: "file_1", quote: "引用", text: "正文" }]
  }), /"citationId": "L1"/);
  assert.match(buildUserPrompt({
    question: "问题",
    history: [{ role: "user", content: "前一个问题" }],
    contexts: []
  }), /历史问答/);
  assert.match(buildRewriteUserPrompt({
    question: "那例外呢？",
    history: [{ role: "assistant", content: "前文讨论的是美元基金投资中国 AI 公司。" }],
    jurisdictions: { cn: 0, us: 1 }
  }), /前文讨论的是美元基金投资中国 AI 公司/);
  assert.equal(modelRequestUrl({ baseUrl: "https://model.example/v1/chat/completions" }), "https://model.example/v1/chat/completions");
});
