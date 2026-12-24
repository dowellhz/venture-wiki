"use strict";

const { Result } = require("../shared/result.js");

async function getLegalSession({ store, sessionId, actor }) {
  const session = await store.getSession(sessionId, { actor });
  return session ? Result.ok({ session }) : Result.fail("法律问答会话不存在或无权访问", { status: 404 });
}

async function clearLegalSessionMessages({ store, sessionId, actor }) {
  const session = await store.getSession(sessionId, { actor });
  if (!session) return Result.fail("法律问答会话不存在或无权访问", { status: 404 });
  if (!store.clearSessionMessages) return Result.fail("当前存储不支持清空法律问答", { status: 501 });
  return Result.ok({ session: await store.clearSessionMessages(session.id) || { ...session, messages: [] } });
}

module.exports = { getLegalSession, clearLegalSessionMessages };
