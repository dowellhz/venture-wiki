const { parseSourceCommand } = require("./commands.js");
const {
  buildFeishuSourceRows,
  formatFeishuRefDetail,
  formatFeishuSourceList,
  formatFeishuSourceNo
} = require("./source-refs.js");
const { resolveEntryForSourceCommand } = require("./company-records.js");
const { extractCompanyName, extractCompanyQueryCommand } = require("./text-utils.js");

function createFeishuSourceCommandFlowService({
  audit,
  entryWorkflowService = null,
  getActiveConversation,
  readConnectorState,
  sendFeishuTextMessage,
  setActiveConversation
}) {
  async function handleRefSlashCommand({ event, config, transport, command }) {
    if (!readConnectorState) {
      const sent = await sendFeishuTextMessage({ event, config, text: "引用服务未启用，暂时不能查看引用详情。" });
      return { ok: true, command: true, ref: true, replied: sent.ok, error: sent.error || "" };
    }
    if (!command.index) {
      const sent = await sendFeishuTextMessage({ event, config, text: "用法：/ref S1。请先发送「来源」查看当前公司的引用编号。" });
      return { ok: true, command: true, ref: true, missingIndex: true, replied: sent.ok, error: sent.error || "" };
    }
    const activeContext = getActiveConversation(event);
    const state = await readConnectorState("feishu.ref.detail", {
      sourceIndex: command.index,
      entryId: activeContext?.entryId || "",
      companyName: extractSourceCommandCompanyName(event)
    });
    const record = resolveEntryForSourceCommand({ event, state, text: event.text, activeContext });
    if (!record?.item) {
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: "还没有选定公司。请先发送「/com 公司名」，例如「/com 星辰天合」，然后再发送「/ref S1」。"
      });
      return { ok: true, command: true, ref: true, missingCompany: true, replied: sent.ok, error: sent.error || "" };
    }
    const entry = record.item;
    if (record.kind === "entry") setActiveConversation(event, entry);
    const rows = buildFeishuSourceRows(entry, state);
    const row = rows[command.index - 1];
    if (!row) {
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: `没有找到 ${formatFeishuSourceNo(command.index)}。请先发送「来源」查看当前公司的引用编号。`
      });
      return { ok: true, command: true, ref: true, missingSource: true, replied: sent.ok, error: sent.error || "" };
    }
    const text = formatFeishuRefDetail(entry, row);
    const sent = await sendFeishuTextMessage({ event, config, text });
    await audit.record("connector.feishu.ref", {
      actor: event.senderName || event.senderId || "飞书",
      companyName: entry.title,
      entryId: entry.id,
      sourceNo: row.no,
      sourceId: row.source?.id || "",
      sourceTitle: row.title,
      refKind: row.ref?.kind || "source",
      refIndex: row.ref?.index ?? -1,
      messageId: event.messageId,
      transport,
      replied: sent.ok
    });
    return { ok: true, command: true, ref: true, entryId: entry.id, sourceNo: row.no, replied: sent.ok, error: sent.error || "" };
  }

  async function handleSourceCommand({ event, config, transport, command: providedCommand = null, slash = false }) {
    const command = providedCommand || parseSourceCommand(event.text);
    if (!command) return null;
    if (!readConnectorState) return null;
    const activeContext = getActiveConversation(event);
    const state = await readConnectorState("feishu.source_command", {
      action: command.action || "list",
      entryId: activeContext?.entryId || "",
      companyName: extractSourceCommandCompanyName(event)
    });
    const record = resolveEntryForSourceCommand({ event, state, text: event.text, activeContext });
    if (!record?.item) {
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: "还没有选定公司。请先发送「/com 公司名」，例如「/com 星辰天合」，然后再发送「/source」或「/source delete S1」。"
      });
      return { ok: true, sourceCommand: true, slash, missingCompany: true, replied: sent.ok, error: sent.error || "" };
    }
    const entry = record.item;
    setActiveConversation(event, entry);
    const rows = buildFeishuSourceRows(entry, state);
    if (command.action === "invalid") {
      const sent = await sendFeishuTextMessage({ event, config, text: "用法：/source 查看来源，或 /source delete S1 删除来源。" });
      return { ok: true, sourceCommand: true, slash, action: "invalid", replied: sent.ok, error: sent.error || "" };
    }
    if (command.action === "list") {
      const text = formatFeishuSourceList(entry, rows);
      const sent = await sendFeishuTextMessage({ event, config, text });
      await audit.record("connector.feishu.source_list", {
        actor: event.senderName || event.senderId || "飞书",
        companyName: entry.title,
        entryId: entry.id,
        messageId: event.messageId,
        transport,
        sources: rows.length,
        replied: sent.ok
      });
      return { ok: true, sourceCommand: true, slash, action: "list", entryId: entry.id, replied: sent.ok, error: sent.error || "" };
    }
    const row = rows[command.index - 1];
    if (!row) {
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: `没有找到 ${formatFeishuSourceNo(command.index)}。请先发送「/source」查看可删除编号。`
      });
      return { ok: true, sourceCommand: true, slash, action: "delete", missingSource: true, replied: sent.ok, error: sent.error || "" };
    }
    if (!entryWorkflowService?.removeEntrySourceRef) {
      const sent = await sendFeishuTextMessage({ event, config, text: "来源删除服务未启用，暂时不能删除引用来源。" });
      return { ok: true, sourceCommand: true, slash, action: "delete", accepted: false, replied: sent.ok, error: sent.error || "" };
    }
    const result = await entryWorkflowService.removeEntrySourceRef({
      entryId: entry.id,
      sourceId: row.source.id,
      refKind: row.ref?.kind || "source",
      refIndex: row.ref?.index ?? -1,
      actor: event.senderName || event.senderId || "飞书"
    });
    const reply = result.ok
      ? `已删除「${entry.title}」的 ${row.no}：${row.title}`
      : `删除失败：${result.error || "未知错误"}`;
    const sent = await sendFeishuTextMessage({ event, config, text: reply });
    await audit.record(result.ok ? "connector.feishu.source_delete" : "connector.feishu.source_delete.failed", {
      actor: event.senderName || event.senderId || "飞书",
      companyName: entry.title,
      entryId: entry.id,
      sourceId: row.source.id,
      refKind: row.ref?.kind || "source",
      refIndex: row.ref?.index ?? -1,
      sourceNo: row.no,
      sourceTitle: row.title,
      messageId: event.messageId,
      transport,
      error: result.error || "",
      replied: sent.ok
    });
    return { ok: true, sourceCommand: true, slash, action: "delete", deleted: Boolean(result.ok), replied: sent.ok, error: sent.error || result.error || "" };
  }

  return { handleRefSlashCommand, handleSourceCommand };
}

function extractSourceCommandCompanyName(event = {}) {
  return extractCompanyName(event.text) || extractCompanyQueryCommand(event) || "";
}

module.exports = { createFeishuSourceCommandFlowService };
