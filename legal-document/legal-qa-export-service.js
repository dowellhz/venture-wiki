"use strict";

const { Result } = require("../shared/result.js");
const { renderLegalQaPdf } = require("./legal-qa-pdf-service.js");

async function exportLegalQaMessagePdf({ store, messageId = "", actor = "", renderPdf = renderLegalQaPdf } = {}) {
  const message = await store.getMessage?.(messageId, { actor });
  if (!message) return Result.fail("法律问答消息不存在或无权访问", { status: 404 });
  if (message.role === "user") return Result.fail("请选择一条回答导出 PDF", { status: 400 });
  const session = await store.getSession?.(message.sessionId, { actor });
  if (!session) return Result.fail("法律问答会话不存在或无权访问", { status: 404 });
  const question = findQuestionForAnswer(session.messages || [], message.id);
  const questionText = question.content || question.answer || session.title || "法律问题";
  const title = `法律问答-${questionText.slice(0, 36)}`;
  const buffer = await renderPdf({
    title,
    question: questionText,
    answer: message.answer || message.content || "",
    citations: message.citations || [],
    retrievalTrace: message.retrievalTrace || null
  });
  return Result.ok({
    buffer,
    filename: `${safeFilename(title)}.pdf`,
    contentType: "application/pdf"
  });
}

function findQuestionForAnswer(messages = [], answerMessageId = "") {
  const items = Array.isArray(messages) ? messages.filter(Boolean) : [];
  const answerIndex = items.findIndex((item) => item.id === answerMessageId);
  const beforeAnswer = answerIndex >= 0 ? items.slice(0, answerIndex) : items;
  return beforeAnswer.slice().reverse().find((item) => item.role === "user") || {};
}

function safeFilename(value = "") {
  return String(value || "法律问答")
    .replace(/[\\/:*?"<>|\r\n]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120) || "法律问答";
}

module.exports = {
  exportLegalQaMessagePdf,
  __private: {
    findQuestionForAnswer,
    safeFilename
  }
};
