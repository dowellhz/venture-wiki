"use strict";

const {
  buildMeetingSumDeliveryUuid,
  buildMeetingSumJobPayload,
  restoreMeetingSumJobCommand
} = require("./meeting-sum-job-command.js");
const { formatMeetingSumCompletionReply } = require("./meeting-sum-reply-formatter.js");
const {
  formatResearchInstructionReceipt
} = require("./research-instruction-receipt.js");

function createFeishuMeetingSumExecutionService({
  audit,
  downloadFeishuFile,
  getConfig = () => ({}),
  meetingSumRuntime,
  sendFeishuFileMessage,
  sendFeishuTextMessage,
  setPendingMeetingSum = () => {},
  startBackgroundJob
} = {}) {
  async function acceptMeetingSum({
    actor,
    config,
    event,
    instructions,
    originalMessageId,
    pdfFile,
    transport
  }) {
    const jobId = `job_feishu_meeting_sum_${safeJobPart(originalMessageId)}`;
    const payload = buildMeetingSumJobPayload({
      actor,
      event,
      instructions,
      originalMessageId,
      pdfFile,
      requestedAt: new Date().toISOString(),
      transport
    });
    const accepted = startBackgroundJob(jobId, (context = {}) => executeMeetingSumJob({
      config,
      context,
      event,
      instructions,
      jobId,
      originalMessageId,
      payload,
      pdfFile,
      requestedAt: payload.requestedAt,
      transport
    }), { type: "meeting-sum", payload });
    const sent = await sendFeishuTextMessage({
      event,
      config,
      text: [
        `已收到会议纪要 PDF：${pdfFile.filename || "未命名文件"}`,
        instructions ? formatResearchInstructionReceipt(instructions, {
          shortPrefix: "补充说明：",
          longPrefix: "长文本公司概要要求"
        }) : "",
        "",
        "正在提取会议内容，并检索公司、团队、核心技术、商业模式、融资、经营与风险等公开资料进行核实。完成后会发送公司概要 PDF。"
      ].filter(Boolean).join("\n")
    });
    await audit.record("connector.feishu.meeting_sum.accepted", {
      actor: payload.actor,
      messageId: originalMessageId,
      materialMessageId: event.messageId,
      transport,
      jobId: accepted.jobId,
      filename: pdfFile.filename || "",
      replied: sent.ok
    });
    return {
      ok: true,
      command: true,
      meetingSum: true,
      accepted: true,
      duplicate: Boolean(accepted.duplicate),
      jobId: accepted.jobId,
      replied: sent.ok
    };
  }

  async function resumeMeetingSumJob(job = {}, context = {}) {
    if (job.type !== "meeting-sum") {
      throw new Error(`unsupported meeting sum job type: ${job.type || ""}`);
    }
    const command = restoreMeetingSumJobCommand(job);
    if (!command.originalMessageId || !command.pdfFile?.fileKey) {
      throw new Error("meeting sum recovery command is incomplete");
    }
    return executeMeetingSumJob({
      ...command,
      config: getConfig(command.configOptions),
      context,
      jobId: job.id,
      payload: job.payload
    });
  }

  async function executeMeetingSumJob(input) {
    const state = cloneState(input.context.checkpointData?.meetingSum);
    const restored = await restoreCompletedReport(input, state);
    const execution = restored || await generateMeetingSum(input, state);
    return deliverMeetingSumResult({ ...input, execution, state });
  }

  async function restoreCompletedReport({ jobId }, state) {
    const reportId = String(state.reportId || "").trim();
    let report = reportId && typeof meetingSumRuntime?.read === "function"
      ? await meetingSumRuntime.read(reportId)
      : null;
    if (!report && typeof meetingSumRuntime?.readByRequestId === "function") {
      report = await meetingSumRuntime.readByRequestId(jobId);
    }
    return report ? { parseFailed: false, result: { ok: true, report } } : null;
  }

  async function generateMeetingSum(input, state) {
    const {
      config, context, event, instructions, jobId, payload, pdfFile, requestedAt, transport
    } = input;
    context.reportProgress?.({
      stage: "meeting-document-download",
      stageIndex: 0,
      status: "running",
      message: `正在下载会议纪要：${pdfFile.filename || "未命名文件"}。`
    });
    let downloaded;
    try {
      downloaded = await downloadFeishuFile({ event, file: pdfFile, config });
      if (!downloaded) throw new Error(`未能下载会议纪要：${pdfFile.filename || "未知文件"}`);
    } catch (error) {
      setPendingMeetingSum(event, {
        instructions,
        actor: payload.actor,
        transport,
        stage: "await_pdf"
      });
      return {
        parseFailed: true,
        result: { ok: false, error: error.message || String(error) }
      };
    }
    const request = {
      filename: downloaded.filename || pdfFile.filename,
      mime: downloaded.mime || pdfFile.mime || "application/pdf",
      dataBase64: downloaded.dataBase64,
      requestId: jobId,
      requestedAt,
      requestedBy: payload.actor,
      focusTopics: instructions ? [instructions] : []
    };
    await updateCheckpoint(context, state, {
      stage: "request-prepared",
      filename: request.filename
    });
    try {
      const result = await meetingSumRuntime.generate(request, {
        signal: context.signal,
        checkpoint: context.checkpoint,
        checkpointData: context.checkpointData,
        onProgress: (progress) => context.reportProgress?.(progress)
      });
      if (result?.ok) {
        await updateCheckpoint(context, state, {
          stage: "report-completed",
          reportId: result.report?.id || result.reportId || "",
          version: Number(result.version || result.report?.version || 0)
        });
      }
      return { parseFailed: false, result };
    } catch (error) {
      return {
        parseFailed: false,
        result: { ok: false, error: error.message || String(error) }
      };
    }
  }

  async function deliverMeetingSumResult(input) {
    const {
      config, context, event, execution, jobId, originalMessageId,
      payload, pdfFile, state, transport
    } = input;
    const { parseFailed, result } = execution;
    const delivery = await resolvePdfDelivery({
      config,
      context,
      event,
      jobId,
      meetingSumRuntime,
      payload,
      result,
      sendFeishuFileMessage,
      state
    });
    const text = result?.ok
      ? formatMeetingSumCompletionReply(result.report, delivery)
      : parseFailed
        ? `会议纪要读取或研究失败：${result?.error || "未知错误"}\n\n原始任务已保留，请重新发送一份 PDF；回复「取消」可取消。`
        : `公司概要生成失败：${result?.error || "未知错误"}`;
    const sent = state.textSent
      ? { ok: true, skipped: true, messageId: state.textMessageId || "" }
      : await sendFeishuTextMessage({
        event,
        config,
        receiveId: payload.recipient?.receiveId,
        receiveIdType: payload.recipient?.receiveIdType,
        text,
        uuid: buildMeetingSumDeliveryUuid(jobId, result?.ok ? "completion-text" : "failure-text")
      });
    if (sent.ok && !state.textSent) {
      await updateCheckpoint(context, state, {
        stage: "delivered",
        textSent: true,
        textMessageId: sent.messageId || ""
      });
    }
    if (!state.auditRecorded) {
      await audit.record(result?.ok ? "connector.feishu.meeting_sum.done" : "connector.feishu.meeting_sum.failed", {
        actor: payload.actor,
        messageId: originalMessageId,
        materialMessageId: event.messageId,
        transport,
        jobId,
        companyName: result?.report?.companyName || "",
        reportId: result?.report?.id || "",
        version: result?.report?.version || 0,
        filename: pdfFile?.filename || "",
        error: result?.error || "",
        replied: sent.ok,
        pdfSent: Boolean(delivery.ok),
        pdfError: delivery.error || ""
      });
      await updateCheckpoint(context, state, { auditRecorded: true });
    }
    return {
      ...result,
      replied: sent.ok,
      pdfSent: Boolean(delivery.ok),
      pdfError: delivery.error || ""
    };
  }

  return { acceptMeetingSum, resumeMeetingSumJob };
}

async function resolvePdfDelivery({
  config,
  context,
  event,
  jobId,
  meetingSumRuntime,
  payload,
  result,
  sendFeishuFileMessage,
  state
}) {
  if (!result?.ok) return { ok: false, error: result?.error || "未知错误" };
  if (state.pdfSent) {
    return { ok: true, skipped: true, messageId: state.pdfMessageId || "" };
  }
  if (!meetingSumRuntime?.renderPdf || !sendFeishuFileMessage) {
    return { ok: false, error: "公司概要 PDF 服务尚未启用" };
  }
  const pdf = await meetingSumRuntime.renderPdf(result.report?.id);
  if (!pdf?.ok) return { ok: false, error: pdf?.error || "PDF 生成失败" };
  try {
    const sent = await sendFeishuFileMessage({
      event,
      config,
      filename: pdf.filename,
      mime: "application/pdf",
      buffer: pdf.buffer,
      receiveId: payload.recipient?.receiveId,
      receiveIdType: payload.recipient?.receiveIdType,
      uuid: buildMeetingSumDeliveryUuid(jobId, "pdf")
    });
    if (!sent?.ok) return { ok: false, error: sent?.error || "飞书 PDF 上传失败" };
    await updateCheckpoint(context, state, {
      stage: "pdf-delivered",
      pdfSent: true,
      pdfMessageId: sent.messageId || "",
      pdfFileKey: sent.fileKey || ""
    });
    return sent;
  } catch (error) {
    return { ok: false, error: error.message || String(error) };
  }
}

function safeJobPart(value) {
  return String(value || Date.now()).replace(/[^A-Za-z0-9_-]/g, "_");
}

function cloneState(value) {
  if (!value || typeof value !== "object") return {};
  return JSON.parse(JSON.stringify(value));
}

async function updateCheckpoint(context, state, patch) {
  Object.assign(state, patch, { updatedAt: new Date().toISOString() });
  if (typeof context?.checkpoint === "function") {
    await context.checkpoint({ meetingSum: { ...state } });
  }
  return state;
}

module.exports = {
  createFeishuMeetingSumExecutionService,
  resolvePdfDelivery
};
