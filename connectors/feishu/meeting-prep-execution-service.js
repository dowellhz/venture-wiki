"use strict";

const { MEETING_PREP_STAGES } = require("./meeting-prep-conversation-state.js");
const { formatMeetingPrepCompletionReply } = require("./meeting-prep-reply-formatter.js");
const {
  generateMeetingPrepWithRetry
} = require("./meeting-prep-generation-retry-service.js");
const {
  resolveSupplementalMaterialType
} = require("../../meeting-prep/meeting-prep-supplemental-material.js");
const {
  buildMeetingPrepDeliveryUuid,
  buildMeetingPrepJobPayload,
  restoreMeetingPrepJobCommand
} = require("./meeting-prep-job-command.js");
const {
  formatResearchInstructionReceipt
} = require("./research-instruction-receipt.js");

function createFeishuMeetingPrepExecutionService({
  audit,
  documentExtractionService = null,
  downloadFeishuFile = null,
  getConfig = () => ({}),
  meetingPrepPdfService = null,
  meetingPrepService = null,
  researchRequestParser = null,
  sendFeishuFileMessage,
  sendFeishuTextMessage,
  setPendingMeetingPrep = () => {},
  startBackgroundJob
} = {}) {
  async function acceptMeetingPrepResearch({
    event,
    config,
    transport,
    prompt,
    actor,
    originalMessageId,
    supplementalFile = null
  }) {
    const jobId = `job_feishu_meeting_prep_${safeJobPart(originalMessageId)}`;
    const payload = buildMeetingPrepJobPayload({
      actor,
      event,
      originalMessageId,
      supplementalFile,
      prompt,
      transport
    });
    const accepted = startBackgroundJob(jobId, async (context = {}) => {
      return executeMeetingPrepJob({
        config,
        context,
        event,
        jobId,
        originalMessageId,
        payload,
        supplementalFile,
        prompt,
        transport
      });
    }, { type: "meeting-prep", payload });
    const sent = await sendFeishuTextMessage({
      event,
      config,
      text: supplementalFile
        ? [
          `已收到 ${supplementalFile.filename || "补充材料"}。`,
          formatResearchInstructionReceipt(prompt, {
            shortPrefix: "开始预研：",
            longPrefix: "已开始预研，长文本要求"
          }),
          "",
          "我会先读取材料，把其中陈述作为待核实线索，再结合公开来源交叉核实和分析；完成后发送完整 PDF 报告。"
        ].join("\n")
        : [
          formatResearchInstructionReceipt(prompt, {
            shortPrefix: "已开始会前研究：",
            longPrefix: "已开始会前研究，长文本要求"
          }),
          "",
          "我会整理公司、团队、行业、论文和近期动态，完成后发送完整 PDF 报告。"
        ].join("\n")
    });
    await audit.record("connector.feishu.meeting_prep.accepted", {
      actor: payload.actor,
      messageId: originalMessageId,
      materialMessageId: supplementalFile ? event.messageId : "",
      transport,
      jobId: accepted.jobId,
      prompt,
      supplementalMaterial: supplementalFile?.filename || "",
      replied: sent.ok
    });
    return {
      ok: true,
      command: true,
      research: true,
      accepted: true,
      duplicate: Boolean(accepted.duplicate),
      jobId: accepted.jobId,
      replied: sent.ok
    };
  }

  async function resumeMeetingPrepJob(job = {}, context = {}) {
    if (job.type !== "meeting-prep") throw new Error(`unsupported meeting prep job type: ${job.type || ""}`);
    const command = restoreMeetingPrepJobCommand(job);
    if (!command.prompt || !command.originalMessageId) {
      throw new Error("meeting prep recovery command is incomplete");
    }
    return executeMeetingPrepJob({
      ...command,
      config: getConfig(command.configOptions),
      context,
      jobId: job.id,
      payload: job.payload
    });
  }

  async function executeMeetingPrepJob(input) {
    const meetingPrepState = cloneMeetingPrepState(input.context.checkpointData?.meetingPrep);
    const execution = await restoreCompletedResearch(meetingPrepState)
      || await runMeetingPrepResearch({ ...input, meetingPrepState });
    return deliverMeetingPrepResult({ ...input, execution, meetingPrepState }, {
      audit,
      meetingPrepPdfService,
      sendFeishuFileMessage,
      sendFeishuTextMessage
    });
  }

  async function restoreCompletedResearch(meetingPrepState) {
    const briefId = String(meetingPrepState.briefId || "").trim();
    if (!briefId || typeof meetingPrepService?.getLatest !== "function") return null;
    const brief = await meetingPrepService.getLatest(briefId);
    if (!brief) return null;
    return {
      materialParseFailed: false,
      request: meetingPrepState.request || null,
      result: {
        ok: true,
        brief,
        version: Number(meetingPrepState.version || brief.version || 0)
      }
    };
  }

  async function runMeetingPrepResearch(input) {
    const {
      config, context, event, jobId, meetingPrepState, originalMessageId,
      payload, supplementalFile, prompt, transport
    } = input;
    let request = meetingPrepState.request || null;
    let materialParseFailed = false;
    try {
      if (!request) {
        reportMaterialExtractionProgress(context, supplementalFile);
        const [parsed, supplementalMaterial] = await Promise.all([
          researchRequestParser.parse(prompt, {
            ...context,
            actor: payload.actor,
            jobId,
            messageId: originalMessageId,
            modelResultCheckpointLimits: { maxUnits: 32, maxBytes: 2 * 1024 * 1024 }
          }),
          supplementalFile
            ? extractSupplementalMaterial({ event, config, supplementalFile }, {
              documentExtractionService,
              downloadFeishuFile,
              context
            })
            : Promise.resolve(null)
        ]);
        if (!parsed?.ok) throw new Error(parsed?.error || "无法理解研究对象");
        if (supplementalFile && !supplementalMaterial?.ok) {
          materialParseFailed = true;
          setPendingMeetingPrep(event, {
            prompt,
            actor: payload.actor,
            transport,
            stage: MEETING_PREP_STAGES.AWAIT_MATERIAL
          });
          throw new Error(supplementalMaterial?.error || "补充材料解析失败");
        }
        request = {
          ...parsed.request,
          generationId: jobId,
          requestedBy: payload.actor,
          sourcePrompt: prompt,
          supplementalMaterials: supplementalMaterial?.material ? [supplementalMaterial.material] : []
        };
        reportMaterialExtractionCompleted(context, supplementalMaterial?.material);
        await updateMeetingPrepCheckpoint(context, meetingPrepState, {
          stage: "request-prepared",
          request
        });
      }
      const result = await generateMeetingPrepWithRetry({
        context,
        meetingPrepService,
        meetingPrepState,
        request
      });
      if (result?.ok) {
        await updateMeetingPrepCheckpoint(context, meetingPrepState, {
          stage: "research-completed",
          briefId: result.brief?.id || "",
          version: Number(result.version || result.brief?.version || 0),
          request
        });
      }
      return { result, request, materialParseFailed };
    } catch (error) {
      if (error?.name === "AbortError") throw error;
      return {
        result: { ok: false, error: error.message || String(error) },
        request,
        materialParseFailed
      };
    }
  }

  return { acceptMeetingPrepResearch, resumeMeetingPrepJob };
}

async function extractSupplementalMaterial(
  { event, config, supplementalFile },
  { context, documentExtractionService, downloadFeishuFile }
) {
  const materialType = resolveSupplementalMaterialType(supplementalFile);
  if (!materialType) return { ok: false, error: "不支持的预研补充材料格式" };
  if (typeof downloadFeishuFile !== "function") {
    return { ok: false, error: "飞书附件下载服务尚未启用" };
  }
  if (!documentExtractionService?.extractFile) {
    return { ok: false, error: "补充材料解析服务尚未启用" };
  }
  const downloaded = await downloadFeishuFile({ event, file: supplementalFile, config });
  if (!downloaded) {
    return { ok: false, error: `未能下载补充材料：${supplementalFile.filename || "未知文件"}` };
  }
  const extracted = await documentExtractionService.extractFile({
    ...downloaded,
    signal: context?.signal,
    onProgress: (progress) => context?.reportProgress?.(progress)
  });
  if (!extracted?.ok) return { ok: false, error: extracted?.error || "补充材料文本抽取失败" };
  return {
    ok: true,
    material: buildSupplementalMaterial({
      downloaded,
      event,
      extracted,
      materialType,
      supplementalFile
    })
  };
}

async function deliverMeetingPrepResult(input, deps) {
  const {
    config, context, event, execution, jobId, meetingPrepState,
    originalMessageId, payload, supplementalFile, prompt, transport
  } = input;
  const { materialParseFailed, request, result } = execution;
  const delivery = await resolvePdfDelivery(input, deps);
  const text = result?.ok
    ? formatMeetingPrepCompletionReply(result.brief, delivery)
    : materialParseFailed
      ? `补充材料读取失败：${result?.error || "未知错误"}\n\n预研主题已保留，请重新发送 .pdf、.ppt 或 .pptx 附件；也可回复「跳过」直接开始。`
      : `会前研究失败：${result?.error || "未知错误"}\n\n原始指令：${prompt}`;
  const sent = meetingPrepState.textSent
    ? { ok: true, skipped: true, messageId: meetingPrepState.textMessageId || "" }
    : await deps.sendFeishuTextMessage({
      event,
      config,
      receiveId: payload.recipient?.receiveId,
      receiveIdType: payload.recipient?.receiveIdType,
      text,
      uuid: buildMeetingPrepDeliveryUuid(jobId, result?.ok ? "completion-text" : "failure-text")
    });
  if (sent.ok && !meetingPrepState.textSent) {
    await updateMeetingPrepCheckpoint(context, meetingPrepState, {
      stage: "delivered",
      textSent: true,
      textMessageId: sent.messageId || ""
    });
  }
  if (!meetingPrepState.auditRecorded) {
    await deps.audit.record(result?.ok ? "connector.feishu.meeting_prep.done" : "connector.feishu.meeting_prep.failed", {
      actor: payload.actor,
      messageId: originalMessageId,
      materialMessageId: supplementalFile ? event.messageId : "",
      transport,
      jobId,
      companyId: result?.brief?.companyId || request?.companyId || "",
      companyName: result?.brief?.companyName || request?.companyName || "",
      version: result?.version || 0,
      error: result?.error || "",
      supplementalMaterial: supplementalFile?.filename || "",
      replied: sent.ok,
      pdfSent: Boolean(delivery.ok),
      pdfError: delivery.error || ""
    });
    await updateMeetingPrepCheckpoint(context, meetingPrepState, { auditRecorded: true });
  }
  return {
    ...result,
    replied: sent.ok,
    pdfSent: Boolean(delivery.ok),
    pdfError: delivery.error || ""
  };
}

async function resolvePdfDelivery(input, deps) {
  const { config, context, event, execution, jobId, meetingPrepState, payload } = input;
  const { result } = execution;
  const delivery = result?.ok && meetingPrepState.pdfSent
    ? { ok: true, skipped: true, messageId: meetingPrepState.pdfMessageId || "" }
    : result?.ok
      ? await deliverMeetingPrepPdf({
        event,
        config,
        brief: result.brief,
        context,
        recipient: payload.recipient,
        uuid: buildMeetingPrepDeliveryUuid(jobId, "pdf")
      }, deps)
      : { ok: false, error: result?.error || "未知错误" };
  if (result?.ok && delivery.ok && !meetingPrepState.pdfSent) {
    await updateMeetingPrepCheckpoint(context, meetingPrepState, {
      stage: "pdf-delivered",
      pdfSent: true,
      pdfMessageId: delivery.messageId || "",
      pdfFileKey: delivery.fileKey || ""
    });
  }
  return delivery;
}

async function deliverMeetingPrepPdf(
  { event, config, brief, context, recipient, uuid },
  { meetingPrepPdfService, sendFeishuFileMessage }
) {
  if (!meetingPrepPdfService?.renderBriefPdf || !sendFeishuFileMessage) {
    return { ok: false, error: "会前研究 PDF 服务尚未启用" };
  }
  const pdf = await meetingPrepPdfService.renderBriefPdf(brief);
  if (!pdf?.ok) return { ok: false, error: pdf?.error || "PDF 生成失败" };
  try {
    context?.reportProgress?.({
      stage: "pdf-delivery",
      stageIndex: 7,
      status: "running",
      message: "报告已生成，正在上传 PDF 到飞书。"
    });
    const sent = await sendFeishuFileMessage({
      event,
      config,
      filename: pdf.filename,
      mime: "application/pdf",
      buffer: pdf.buffer,
      receiveId: recipient?.receiveId,
      receiveIdType: recipient?.receiveIdType,
      uuid
    });
    return sent?.ok ? sent : { ok: false, error: sent?.error || "飞书 PDF 上传失败" };
  } catch (error) {
    return { ok: false, error: error.message || String(error) };
  }
}

function buildSupplementalMaterial({
  downloaded,
  event,
  extracted,
  materialType,
  supplementalFile
}) {
  return {
    id: `feishu-meeting-material:${event.messageId}:${supplementalFile.fileKey || supplementalFile.filename || "file"}`,
    filename: downloaded.filename || supplementalFile.filename || materialType.defaultFilename,
    text: extracted.markdown || extracted.text || "",
    engine: extracted.engine || "",
    sourceType: materialType.sourceType,
    path: `feishu-file://${event.messageId}/${supplementalFile.fileKey || ""}`,
    stagedPath: extracted.stagedPath || "",
    size: downloaded.size || supplementalFile.size || 0,
    messageId: event.messageId
  };
}

function reportMaterialExtractionProgress(context, supplementalFile) {
  if (!supplementalFile) return;
  context.reportProgress?.({
    stage: "material-extraction",
    stageIndex: 0,
    status: "running",
    message: `正在读取补充材料：${supplementalFile.filename || "未命名附件"}。`
  });
}

function reportMaterialExtractionCompleted(context, material) {
  if (!material) return;
  context.reportProgress?.({
    stage: "material-extraction",
    stageIndex: 0,
    status: "completed",
    message: `补充材料读取完成：${material.filename}，提取 ${String(material.text || "").length} 个字符。`,
    detail: `engine=${material.engine || "unknown"} textChars=${String(material.text || "").length}`
  });
}

function safeJobPart(value) {
  return String(value || Date.now()).replace(/[^A-Za-z0-9_-]/g, "_");
}

function cloneMeetingPrepState(value) {
  if (!value || typeof value !== "object") return {};
  return JSON.parse(JSON.stringify(value));
}

async function updateMeetingPrepCheckpoint(context, state, patch) {
  Object.assign(state, patch, { updatedAt: new Date().toISOString() });
  if (typeof context?.checkpoint === "function") {
    await context.checkpoint({ meetingPrep: { ...state } });
  }
  return state;
}

module.exports = {
  createFeishuMeetingPrepExecutionService
};
