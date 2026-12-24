"use strict";

const {
  createFeishuMeetingSumExecutionService
} = require("./meeting-sum-execution-service.js");
const {
  formatResearchInstructionReceipt
} = require("./research-instruction-receipt.js");

function createFeishuMeetingSumFlowService({
  audit,
  clearPendingMeetingSum = () => {},
  downloadFeishuFile,
  getConfig = () => ({}),
  getPendingMeetingSum = () => null,
  meetingSumRuntime,
  sendFeishuFileMessage,
  sendFeishuTextMessage,
  setPendingMeetingSum = () => {},
  startBackgroundJob
} = {}) {
  const { acceptMeetingSum, resumeMeetingSumJob } = createFeishuMeetingSumExecutionService({
    audit,
    downloadFeishuFile,
    getConfig,
    meetingSumRuntime,
    sendFeishuFileMessage,
    sendFeishuTextMessage,
    setPendingMeetingSum,
    startBackgroundJob
  });

  async function handleMeetingSumSlashCommand({ event, config, transport, command }) {
    if (command.action === "invalid") {
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: `内容过长：/sum 最多支持 ${command.maxChars} 个字符，请精简后重试。该消息不会作为资料入库。`
      });
      await audit.record("connector.feishu.meeting_sum.invalid", {
        actor: event.senderName || event.senderId || "飞书",
        messageId: event.messageId,
        transport,
        reason: command.reason || "invalid",
        replied: sent.ok
      });
      return {
        ok: true,
        command: true,
        meetingSum: true,
        invalid: true,
        reason: command.reason || "invalid",
        replied: sent.ok
      };
    }
    if (command.action === "help") {
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: [
          "用法：/sum 一句话",
          "例如：/sum 请整理示例科技的完整公司概要，重点核实核心技术和融资历史。",
          "发送指令后，再发送一份 PDF 格式的会议纪要。注：示例公司为虚构。"
        ].join("\n")
      });
      return { ok: true, command: true, meetingSum: true, help: true, replied: sent.ok };
    }
    if (!meetingSumRuntime?.generate) {
      const sent = await sendFeishuTextMessage({ event, config, text: "公司概要服务尚未启用。" });
      return { ok: true, command: true, meetingSum: true, unavailable: true, replied: sent.ok };
    }
    setPendingMeetingSum(event, {
      instructions: command.instructions,
      actor: event.senderName || event.senderId || "飞书",
      transport,
      stage: "await_pdf"
    });
    const sent = await sendFeishuTextMessage({
      event,
      config,
      text: [
        formatResearchInstructionReceipt(command.instructions, {
          shortPrefix: "已收到公司概要要求：",
          longPrefix: "已收到长文本公司概要要求"
        }),
        "下一步：请在下一条消息发送一份 PDF 格式的会议纪要。",
        "会议内容只作为待核实线索；系统会补充搜索公司与其技术，并核实关键数据。没有可靠信息的字段会保持为空，不会编造。",
        "回复「取消」可取消。"
      ].join("\n")
    });
    await audit.record("connector.feishu.meeting_sum.document_awaiting", {
      actor: event.senderName || event.senderId || "飞书",
      messageId: event.messageId,
      transport,
      instructions: command.instructions,
      replied: sent.ok
    });
    return {
      ok: true,
      command: true,
      meetingSum: true,
      awaitingPdf: true,
      replied: sent.ok
    };
  }

  async function handlePendingMeetingSumReply({ event, config, transport }) {
    const pending = getPendingMeetingSum(event);
    if (!pending) return null;
    if (pending.messageId && pending.messageId === event.messageId) return null;
    const text = String(event.text || "").trim();
    if (isCancelReply(text)) {
      clearPendingMeetingSum(event);
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: "已取消本次公司概要任务，未启动研究。"
      });
      await audit.record("connector.feishu.meeting_sum.cancelled", {
        actor: event.senderName || event.senderId || pending.actor || "飞书",
        messageId: event.messageId,
        originalMessageId: pending.messageId || "",
        transport,
        replied: sent.ok
      });
      return { ok: true, meetingSum: true, cancelled: true, replied: sent.ok };
    }
    const files = Array.isArray(event.files) ? event.files : [];
    const pdfFile = files.find(isPdfFile);
    if (!pdfFile) {
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: files.length
          ? "公司概要只接受 PDF 格式的会议纪要，请重新发送 .pdf 文件；回复「取消」可取消。"
          : "当前正在等待会议纪要，请发送一份 .pdf 文件；回复「取消」可取消。"
      });
      return {
        ok: true,
        meetingSum: true,
        awaitingPdf: true,
        unsupportedAttachment: files.length > 0,
        replied: sent.ok
      };
    }
    clearPendingMeetingSum(event);
    return acceptMeetingSum({
      actor: pending.actor || event.senderName || event.senderId || "飞书",
      config,
      event,
      instructions: pending.instructions,
      originalMessageId: pending.messageId || event.messageId,
      pdfFile,
      transport
    });
  }

  return {
    handleMeetingSumSlashCommand,
    handlePendingMeetingSumReply,
    resumeMeetingSumJob
  };
}

function isPdfFile(file = {}) {
  return /\.pdf$/i.test(String(file.filename || "").trim())
    || String(file.mime || "").toLowerCase() === "application/pdf";
}

function isCancelReply(value) {
  return /^(?:取消|终止|停止|算了)[。.!！\s]*$/.test(String(value || "").trim());
}

module.exports = {
  createFeishuMeetingSumFlowService,
  isPdfFile
};
