"use strict";

const {
  MEETING_PREP_EVENTS,
  MEETING_PREP_STAGES,
  transitionMeetingPrepConversation
} = require("./meeting-prep-conversation-state.js");
const {
  formatMeetingPrepCompletionReply,
  formatMeetingPrepReply
} = require("./meeting-prep-reply-formatter.js");
const {
  createFeishuMeetingPrepExecutionService
} = require("./meeting-prep-execution-service.js");
const {
  isSupportedSupplementalMaterial
} = require("../../meeting-prep/meeting-prep-supplemental-material.js");
const {
  formatResearchInstructionReceipt
} = require("./research-instruction-receipt.js");

function createFeishuMeetingPrepFlowService({
  audit,
  clearPendingMeetingPrep = () => {},
  documentExtractionService = null,
  downloadFeishuFile = null,
  getConfig = () => ({}),
  getPendingMeetingPrep = () => null,
  meetingPrepService = null,
  meetingPrepPdfService = null,
  researchRequestParser = null,
  sendFeishuFileMessage,
  sendFeishuTextMessage,
  setPendingMeetingPrep = () => {},
  startBackgroundJob,
  updatePendingMeetingPrep = () => {}
} = {}) {
  const { acceptMeetingPrepResearch, resumeMeetingPrepJob } = createFeishuMeetingPrepExecutionService({
    audit,
    documentExtractionService,
    downloadFeishuFile,
    getConfig,
    meetingPrepPdfService,
    meetingPrepService,
    researchRequestParser,
    sendFeishuFileMessage,
    sendFeishuTextMessage,
    setPendingMeetingPrep,
    startBackgroundJob
  });

  async function handleResearchSlashCommand({ event, config, transport, command }) {
    if (command.action === "invalid") {
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: `内容过长：/prep 最多支持 ${command.maxChars} 个字符，请精简后重试。该消息不会作为资料入库。`
      });
      await audit.record("connector.feishu.meeting_prep.invalid", {
        actor: event.senderName || event.senderId || "飞书",
        messageId: event.messageId,
        transport,
        reason: command.reason || "invalid",
        replied: sent.ok
      });
      return {
        ok: true,
        command: true,
        research: true,
        invalid: true,
        reason: command.reason || "invalid",
        replied: sent.ok
      };
    }
    if (command.action === "help") {
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: "用法：/prep 一句话\n例如：/prep 我要见示例科技，创始人是林晓，重点了解企业智能产品和商业模式。\n注：示例公司及人物均为虚构。"
      });
      return { ok: true, command: true, research: true, help: true, replied: sent.ok };
    }
    if (!meetingPrepService?.generate || !researchRequestParser?.parse) {
      const sent = await sendFeishuTextMessage({ event, config, text: "会前研究服务尚未启用。" });
      return { ok: true, command: true, research: true, unavailable: true, replied: sent.ok };
    }

    setPendingMeetingPrep(event, {
      prompt: command.prompt,
      actor: event.senderName || event.senderId || "飞书",
      transport,
      stage: MEETING_PREP_STAGES.CONFIRM_MATERIAL
    });
    const sent = await sendFeishuTextMessage({
      event,
      config,
      text: [
        formatResearchInstructionReceipt(command.prompt, {
          shortPrefix: "已收到预研主题：",
          longPrefix: "已收到长文本预研要求"
        }),
        "下一步：是否需要补充 PDF 或 PowerPoint 材料？",
        "回复「不需要」立即开始；回复「需要」后发送材料；也可以直接发送 .pdf、.ppt 或 .pptx 附件。",
        "回复「取消」可取消。",
        "材料中的陈述会作为待核实线索，系统将结合公开来源逐项核实并分析。"
      ].join("\n")
    });
    await audit.record("connector.feishu.meeting_prep.material_prompted", {
      actor: event.senderName || event.senderId || "飞书",
      messageId: event.messageId,
      transport,
      prompt: command.prompt,
      replied: sent.ok
    });
    return {
      ok: true,
      command: true,
      research: true,
      pendingMaterialConfirmation: true,
      replied: sent.ok
    };
  }

  async function handlePendingMeetingPrepReply({ event, config, transport }) {
    const pending = getPendingMeetingPrep(event);
    if (!pending) return null;
    if (pending.messageId && pending.messageId === event.messageId) return null;

    const files = Array.isArray(event.files) ? event.files : [];
    if (files.length) {
      const supplementalFile = files.find(isSupportedSupplementalMaterial);
      if (!supplementalFile) {
        const sent = await sendFeishuTextMessage({
          event,
          config,
          text: "当前预研正在等待补充材料，请发送 .pdf、.ppt 或 .pptx 附件；如不再补充，请回复「跳过」。"
        });
        return { ok: true, research: true, awaitingMaterial: true, unsupportedAttachment: true, replied: sent.ok };
      }
      return completePendingMeetingPrep({
        event,
        config,
        transport,
        pending,
        transitionEvent: MEETING_PREP_EVENTS.ATTACH_MATERIAL,
        supplementalFile
      });
    }

    const text = String(event.text || "").trim();
    if (isCancelReply(text)) {
      const transitioned = transitionMeetingPrepConversation(pending, MEETING_PREP_EVENTS.CANCEL);
      if (!transitioned.ok) return transitioned;
      clearPendingMeetingPrep(event);
      const sent = await sendFeishuTextMessage({ event, config, text: "已取消本次预研，未启动研究任务。" });
      await audit.record("connector.feishu.meeting_prep.cancelled", {
        actor: event.senderName || event.senderId || pending.actor || "飞书",
        messageId: event.messageId,
        originalMessageId: pending.messageId || "",
        transport
      });
      return { ok: true, research: true, cancelled: true, replied: sent.ok };
    }

    if ((pending.stage || MEETING_PREP_STAGES.CONFIRM_MATERIAL) === MEETING_PREP_STAGES.CONFIRM_MATERIAL) {
      if (isMaterialRequestedReply(text)) {
        const transitioned = transitionMeetingPrepConversation(pending, MEETING_PREP_EVENTS.REQUEST_MATERIAL);
        if (!transitioned.ok) return transitioned;
        updatePendingMeetingPrep(event, { stage: transitioned.stage });
        const sent = await sendFeishuTextMessage({
          event,
          config,
          text: "好的，请在下一条消息发送一份 .pdf、.ppt 或 .pptx 附件。收到后我会读取内容，并结合公开来源核实和分析；回复「跳过」可直接开始。"
        });
        await audit.record("connector.feishu.meeting_prep.material_awaiting", {
          actor: event.senderName || event.senderId || pending.actor || "飞书",
          messageId: event.messageId,
          originalMessageId: pending.messageId || "",
          transport,
          replied: sent.ok
        });
        return { ok: true, research: true, awaitingMaterial: true, replied: sent.ok };
      }
      if (isMaterialSkippedReply(text)) {
        return completePendingMeetingPrep({
          event,
          config,
          transport,
          pending,
          transitionEvent: MEETING_PREP_EVENTS.SKIP_MATERIAL
        });
      }
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: "请回复「需要」并随后发送 PDF 或 PowerPoint，或回复「不需要」直接开始预研；回复「取消」可取消。"
      });
      return { ok: true, research: true, pendingMaterialConfirmation: true, replied: sent.ok };
    }

    if (isMaterialSkippedReply(text)) {
      return completePendingMeetingPrep({
        event,
        config,
        transport,
        pending,
        transitionEvent: MEETING_PREP_EVENTS.SKIP_MATERIAL
      });
    }
    const sent = await sendFeishuTextMessage({
      event,
      config,
      text: "请发送一份 .pdf、.ppt 或 .pptx 附件；如不再补充，请回复「跳过」直接开始，或回复「取消」。"
    });
    return { ok: true, research: true, awaitingMaterial: true, replied: sent.ok };
  }

  async function completePendingMeetingPrep({
    event,
    config,
    transport,
    pending,
    transitionEvent,
    supplementalFile = null
  }) {
    const transitioned = transitionMeetingPrepConversation(pending, transitionEvent);
    if (!transitioned.ok) return transitioned;
    clearPendingMeetingPrep(event);
    return acceptMeetingPrepResearch({
      event,
      config,
      transport,
      prompt: pending.prompt,
      actor: pending.actor || event.senderName || event.senderId || "飞书",
      originalMessageId: pending.messageId || event.messageId,
      supplementalFile
    });
  }

  return { handlePendingMeetingPrepReply, handleResearchSlashCommand, resumeMeetingPrepJob };
}

function isMaterialRequestedReply(value) {
  return /^(?:是|是的|需要|要|有|补充|确认|好的|好|可以|需要补充|要补充)(?:\s*(?:PPT|材料))?[。.!！\s]*$/i.test(String(value || "").trim());
}

function isMaterialSkippedReply(value) {
  return /^(?:否|不要|不需要|不用|没有|无|不补充|跳过|直接开始|开始)(?:\s*(?:PPT|材料))?[。.!！\s]*$/i.test(String(value || "").trim());
}

function isCancelReply(value) {
  return /^(?:取消|终止|停止|算了)[。.!！\s]*$/.test(String(value || "").trim());
}

module.exports = {
  createFeishuMeetingPrepFlowService,
  formatMeetingPrepCompletionReply,
  formatMeetingPrepReply,
  isSupportedSupplementalMaterial
};
