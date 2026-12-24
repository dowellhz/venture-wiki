const { Result } = require("../../shared/result.js");
const { sendFeishuFileMessage } = require("./sender.js");
const { buildCompanyIntroReply } = require("./reply-formatters.js");
const { findCompanyEntry } = require("./company-records.js");

function createFeishuEntryDeliveryService({
  audit,
  entryPdfService = null,
  fetchImpl,
  readConnectorState,
  sendFeishuTextMessage,
  setActiveConversation
}) {
  async function notifyIngestCompletion({ event, config, transport, result, companyName, jobId }) {
    try {
      if (!result?.ok) {
        const sent = await sendFeishuTextMessage({
          event,
          config,
          text: `「${companyName}」入库失败：${result?.error || "未知错误"}`
        });
        await audit.record("connector.feishu.ingest.done.failed", {
          actor: event.senderName || event.senderId || "飞书",
          companyName,
          messageId: event.messageId,
          transport,
          jobId,
          error: result?.error || "",
          replied: sent.ok
        });
        return { ok: false, replied: sent.ok };
      }
      const state = result.state || (readConnectorState ? await readConnectorState("feishu.ingest.done.lookup", { companyName, jobId }) : null);
      const entry = findIngestResultEntry(state, result, companyName);
      if (!entry) {
        const sent = await sendFeishuTextMessage({
          event,
          config,
          text: `「${result.entryTitle || result.companyName || companyName}」入库完成，但没有找到可发送的公司详情 PDF。`
        });
        await audit.record("connector.feishu.ingest.done.no_entry", {
          actor: event.senderName || event.senderId || "飞书",
          companyName,
          messageId: event.messageId,
          transport,
          jobId,
          entryId: result.entryId || "",
          replied: sent.ok
        });
        return { ok: false, replied: sent.ok };
      }
      setActiveConversation(event, entry);
      const sent = await sendFeishuTextMessage({ event, config, text: buildCompanyContextReply(entry) });
      const pdfSent = await sendEntryPdfMessage({ event, config, entry, transport });
      await audit.record("connector.feishu.ingest.done", {
        actor: event.senderName || event.senderId || "飞书",
        companyName: entry.title,
        entryId: entry.id,
        messageId: event.messageId,
        transport,
        jobId,
        replied: sent.ok,
        pdfSent: Boolean(pdfSent?.ok),
        pdfError: pdfSent?.error || ""
      });
      return { ok: true, entryId: entry.id, replied: sent.ok, pdfSent: Boolean(pdfSent?.ok) };
    } catch (error) {
      await audit.record("connector.feishu.ingest.done.notify_failed", {
        actor: event.senderName || event.senderId || "飞书",
        companyName,
        messageId: event.messageId,
        transport,
        jobId,
        error: error.message || String(error)
      });
      return Result.fail(error.message || String(error));
    }
  }

  async function sendEntryPdfMessage({ event, config, entry, transport }) {
    if (!entryPdfService?.renderEntryPdf || !entry?.id) return { ok: false, skipped: true, error: "" };
    try {
      const pdf = await entryPdfService.renderEntryPdf(entry.id);
      if (!pdf.ok) return Result.fail(pdf.error || "PDF 生成失败");
      const sent = await sendFeishuFileMessage({
        event,
        config,
        filename: pdf.filename,
        mime: "application/pdf",
        buffer: pdf.buffer,
        fetchImpl
      });
      await audit.record("connector.feishu.company_pdf", {
        actor: event.senderName || event.senderId || "飞书",
        companyName: entry.title,
        entryId: entry.id,
        messageId: event.messageId,
        transport,
        sent: Boolean(sent.ok),
        error: sent.error || ""
      });
      return sent;
    } catch (error) {
      await audit.record("connector.feishu.company_pdf.failed", {
        actor: event.senderName || event.senderId || "飞书",
        companyName: entry.title,
        entryId: entry.id,
        messageId: event.messageId,
        transport,
        error: error.message || String(error)
      });
      return Result.fail(error.message || String(error));
    }
  }

  return { notifyIngestCompletion, sendEntryPdfMessage };
}

function findIngestResultEntry(state, result = {}, companyName = "") {
  const entries = state?.entries || [];
  return entries.find((entry) => entry.id && entry.id === result.entryId)
    || findCompanyEntry(state || {}, result.entryTitle || result.companyName || companyName);
}

function buildCompanyContextReply(entry) {
  return `当前已切换到「${entry.title}」公司对话\n\n${buildCompanyIntroReply(entry)}`;
}

module.exports = { createFeishuEntryDeliveryService };
