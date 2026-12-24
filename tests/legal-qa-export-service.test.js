"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { exportLegalQaMessagePdf } = require("../legal-document/legal-qa-export-service.js");

test("legal qa export service exports answer with matching previous question", async () => {
  let renderedPayload = null;
  const result = await exportLegalQaMessagePdf({
    messageId: "answer_1",
    actor: "tester",
    renderPdf: async (payload) => {
      renderedPayload = payload;
      return Buffer.from("%PDF qa");
    },
    store: {
      getMessage: async () => ({
        id: "answer_1",
        sessionId: "session_1",
        role: "assistant",
        answer: "需要通知。[L1]",
        citations: [{ id: "L1" }],
        retrievalTrace: { status: "grounded" }
      }),
      getSession: async () => ({
        id: "session_1",
        title: "默认标题",
        messages: [
          { id: "question_1", role: "user", content: "哪些交易需要通知？" },
          { id: "answer_1", role: "assistant", answer: "需要通知。[L1]" }
        ]
      })
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.buffer.toString(), "%PDF qa");
  assert.match(result.filename, /法律问答-哪些交易需要通知/);
  assert.equal(renderedPayload.question, "哪些交易需要通知？");
  assert.equal(renderedPayload.answer, "需要通知。[L1]");
});

test("legal qa export service rejects user messages", async () => {
  const result = await exportLegalQaMessagePdf({
    messageId: "question_1",
    store: {
      getMessage: async () => ({ id: "question_1", role: "user" })
    }
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
});
