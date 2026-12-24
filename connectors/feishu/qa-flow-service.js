const { formatQaReply } = require("./reply-formatters.js");

function createFeishuQaFlowService({
  audit,
  getActiveConversation,
  getRecentConversationHistory,
  qaService = null,
  rememberConversationMessage,
  selectionHandler,
  sendFeishuTextMessage,
  startBackgroundJob
}) {
  async function handleMissingActiveCompanyPrompt({ event, config, transport }) {
    const sent = await sendFeishuTextMessage({
      event,
      config,
      text: "还没有选定公司。请先发送「公司：公司名」，例如「公司：星辰天合」。之后可以直接继续提问。"
    });
    await audit.record("connector.feishu.company_context.missing", {
      actor: event.senderName || event.senderId || "飞书",
      messageId: event.messageId,
      text: String(event.text || "").slice(0, 120),
      transport,
      replied: sent.ok
    });
    return { ok: true, guidance: true, replied: sent.ok, error: sent.error || "" };
  }

  async function handleActiveCompanyQuestion({ event, config, transport }) {
    const context = getActiveConversation(event);
    if (!context?.entryId || !qaService?.answerQuestion) return null;
    const question = String(event.text || "").trim();
    const jobId = `job_feishu_qa_${event.messageId.replace(/[^A-Za-z0-9_-]/g, "_")}`;
    const accepted = startBackgroundJob(jobId, async () => {
      let result;
      try {
        result = await qaService.answerQuestion({
          entryId: context.entryId,
          question,
          conversationHistory: getRecentConversationHistory(event, 10)
        });
      } catch (error) {
        result = { ok: false, error: error?.message || String(error) };
      }
      selectionHandler.rememberQaSelectionList(event, result);
      const answerText = formatQaReply(context, result);
      const sent = await sendFeishuTextMessage({ event, config, text: answerText });
      rememberConversationMessage(event, "assistant", answerText);
      await audit.record("connector.feishu.company_qa", {
        actor: event.senderName || event.senderId || "飞书",
        companyName: context.companyName,
        entryId: context.entryId,
        messageId: event.messageId,
        transport,
        question,
        historyTurns: getRecentConversationHistory(event, 10).length,
        replied: sent.ok
      });
      return { ok: true, replied: sent.ok };
    });
    return {
      ok: true,
      qa: true,
      accepted: true,
      jobId: accepted.jobId,
      companyName: context.companyName,
      entryId: context.entryId,
      question
    };
  }

  async function handleGlobalQuestion({ event, config, transport, label = "全局" }) {
    if (!qaService?.answerQuestion) return null;
    const question = String(event.text || "").trim();
    const jobId = `job_feishu_qa_global_${event.messageId.replace(/[^A-Za-z0-9_-]/g, "_")}`;
    const accepted = startBackgroundJob(jobId, async () => {
      let result;
      try {
        result = await qaService.answerQuestion({
          question,
          conversationHistory: getRecentConversationHistory(event, 10)
        });
      } catch (error) {
        result = { ok: false, error: error?.message || String(error) };
      }
      selectionHandler.rememberQaSelectionList(event, result);
      const answerText = formatQaReply({ companyName: label || "全局" }, result);
      const sent = await sendFeishuTextMessage({ event, config, text: answerText });
      rememberConversationMessage(event, "assistant", answerText);
      await audit.record("connector.feishu.global_qa", {
        actor: event.senderName || event.senderId || "飞书",
        messageId: event.messageId,
        transport,
        question,
        label,
        engine: result.engine || "",
        historyTurns: getRecentConversationHistory(event, 10).length,
        replied: sent.ok
      });
      return { ok: true, replied: sent.ok };
    });
    return {
      ok: true,
      qa: true,
      global: true,
      accepted: true,
      jobId: accepted.jobId,
      question
    };
  }

  return {
    handleActiveCompanyQuestion,
    handleGlobalQuestion,
    handleMissingActiveCompanyPrompt
  };
}

module.exports = { createFeishuQaFlowService };
