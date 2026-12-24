const { Result } = require("../../shared/result.js");
const { buildCompanyIntroReply } = require("./reply-formatters.js");
const { findCompanyRecord, namesMatch } = require("./company-records.js");
const { sanitizeJobId } = require("./text-utils.js");

function createFeishuCompanyEntryFlowService({
  audit,
  clearPendingCreation,
  entryWorkflowService = null,
  getActiveConversation,
  getPendingCreation,
  handleActiveCompanyQuestion,
  ingestService,
  qaService = null,
  readConnectorState,
  resolvePendingConfirmationIntent,
  sendEntryPdfMessage,
  sendFeishuTextMessage,
  setActiveConversation,
  setPendingCreation,
  startBackgroundJob
}) {
  async function handleCompanyIntroQuery({ event, config, transport, companyName, record: knownRecord }) {
    const state = knownRecord ? null : await readConnectorState("feishu.company_intro.lookup", { companyName });
    const record = knownRecord || findCompanyRecord(state, companyName);
    if (!record) {
      setPendingCreation(event, companyName);
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: `没有在本地知识库找到「${companyName}」。是否建立这个公司的档案？\n\n回复「确认」或「建立」后，我会在后台检索公开资料、生成公司档案并自动发布，再把详情 PDF 发给你。`
      });
      await audit.record("connector.feishu.company_create.prompt", {
        actor: event.senderName || event.senderId || "飞书",
        companyName,
        messageId: event.messageId,
        transport,
        replied: sent.ok
      });
      return { ok: true, query: true, found: false, companyName, replied: sent.ok, error: sent.error || "" };
    }
    const entry = record.item;
    const previousContext = getActiveConversation(event);
    if (record.kind === "entry") setActiveConversation(event, entry);
    const answer = buildCompanyContextReply(entry);
    const sent = await sendFeishuTextMessage({ event, config, text: answer });
    const pdfSent = await sendEntryPdfMessage({ event, config, entry, transport });
    await audit.record("connector.feishu.company_query.hit", {
      actor: event.senderName || event.senderId || "飞书",
      companyName: entry.title,
      entryId: entry.id,
      recordKind: record.kind,
      switched: Boolean(previousContext?.entryId && previousContext.entryId !== entry.id),
      messageId: event.messageId,
      transport,
      replied: sent.ok,
      pdfSent: Boolean(pdfSent?.ok),
      pdfError: pdfSent?.error || ""
    });
    return { ok: true, query: true, found: true, companyName: entry.title, recordKind: record.kind, replied: sent.ok, pdfSent: Boolean(pdfSent?.ok), error: sent.error || pdfSent?.error || "" };
  }

  async function handleCompanyFieldQuestion({ event, config, transport, companyName, question, record: knownRecord = null }) {
    if (!readConnectorState) return null;
    const state = knownRecord ? null : await readConnectorState("feishu.company_field.lookup", { companyName });
    const record = knownRecord || findCompanyRecord(state, companyName);
    if (!record) return handleCompanyIntroQuery({ event, config, transport, companyName });
    if (record.kind === "entry") setActiveConversation(event, record.item);
    if (!qaService?.answerQuestion || record.kind !== "entry") {
      return handleCompanyIntroQuery({ event, config, transport, companyName, record });
    }
    const routedEvent = { ...event, text: question || event.text };
    setActiveConversation(routedEvent, record.item);
    return handleActiveCompanyQuestion({ event: routedEvent, config, transport });
  }

  async function handleCompanyCreationConfirmation({ event, config, transport }) {
    const pending = getPendingCreation(event);
    if (!pending?.companyName) return null;
    const confirmation = await resolvePendingConfirmationIntent({
      event,
      transport,
      pending: { creation: true, material: false, stage: "confirm_create_company" }
    });
    if (confirmation.intent === "cancel") {
      clearPendingCreation(event);
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: `已取消为「${pending.companyName}」创建公司档案。`
      });
      return { ok: true, create: true, cancelled: true, companyName: pending.companyName, replied: sent.ok, error: sent.error || "" };
    }
    if (confirmation.intent !== "confirm") return null;
    clearPendingCreation(event);
    if (!entryWorkflowService?.approveDraft) {
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: `已收到确认，但自动建档服务未配置，暂时不能为「${pending.companyName}」自动建档。`
      });
      return { ok: true, create: true, accepted: false, companyName: pending.companyName, replied: sent.ok };
    }
    const companyName = pending.companyName;
    const jobId = `job_feishu_create_${sanitizeJobId(`${event.messageId}_${companyName}`)}`;
    const accepted = startBackgroundJob(jobId, async (context = {}) => {
      await audit.record("connector.feishu.company_create.start", {
        actor: event.senderName || event.senderId || "飞书",
        companyName,
        messageId: event.messageId,
        transport,
        jobId
      });
      try {
        const result = await autoCreateAndPublishCompany({ event, companyName, context });
        const text = result.ok
          ? buildCompanyContextReply(result.entry)
          : `「${companyName}」自动建档失败：${result.error || "未知错误"}`;
        const sent = await sendFeishuTextMessage({ event, config, text });
        const pdfSent = result.ok
          ? await sendEntryPdfMessage({ event, config, entry: result.entry, transport })
          : { ok: false, skipped: true, error: "" };
        await audit.record(result.ok ? "connector.feishu.company_create.done" : "connector.feishu.company_create.failed", {
          actor: event.senderName || event.senderId || "飞书",
          companyName,
          messageId: event.messageId,
          transport,
          jobId,
          entryId: result.entry?.id || "",
          error: result.error || "",
          replied: sent.ok,
          pdfSent: Boolean(pdfSent?.ok),
          pdfError: pdfSent?.error || ""
        });
        return { ...result, replied: sent.ok, pdfSent: Boolean(pdfSent?.ok), pdfError: pdfSent?.error || "" };
      } catch (error) {
        const message = error?.message || String(error || "未知错误");
        const sent = await sendFeishuTextMessage({
          event,
          config,
          text: `「${companyName}」自动建档失败：${message}`
        });
        await audit.record("connector.feishu.company_create.failed", {
          actor: event.senderName || event.senderId || "飞书",
          companyName,
          messageId: event.messageId,
          transport,
          jobId,
          error: message,
          replied: sent.ok
        });
        return Result.fail(message, { replied: sent.ok });
      }
    });
    const sent = await sendFeishuTextMessage({
      event,
      config,
      text: `已收到创建公司指令，正在为「${companyName}」后台建档。完成后会自动发布并把详情 PDF 发给你。`
    });
    return {
      ok: true,
      create: true,
      accepted: true,
      jobId: accepted.jobId,
      duplicate: Boolean(accepted.duplicate),
      companyName,
      replied: sent.ok
    };
  }

  async function autoCreateAndPublishCompany({ event, companyName, context = {} }) {
    const beforeState = readConnectorState ? await readConnectorState("feishu.company_auto_create.before", { companyName }) : {};
    const beforeDraftIds = new Set((beforeState?.drafts || []).map((draft) => draft.id));
    const beforeEntryIds = new Set((beforeState?.entries || []).map((entry) => entry.id));
    const ingestResult = await ingestService.ingestMaterials({
      companyName,
      uploader: event.senderName || event.senderId || "飞书",
      channel: "飞书",
      sourceType: "互联网自动补全",
      materials: [{
        title: `${companyName} 空白入库`,
        text: "",
        path: `feishu-create://${event.messageId}/${companyName}`,
        version: `feishu-create:${event.messageId}:${companyName}`,
        companyName,
        channel: "飞书",
        sourceType: "互联网自动补全"
      }]
    }, context);
    if (!ingestResult?.ok) return Result.fail(ingestResult?.error || "入库失败");

    const afterIngestState = readConnectorState ? await readConnectorState("feishu.company_auto_create.after_ingest", { companyName }) : ingestResult.state;
    const publishedEntry = (afterIngestState?.entries || [])
      .filter((entry) => !beforeEntryIds.has(entry.id))
      .find((entry) => entry.type === "公司" && namesMatch(entry.title, companyName))
      || (afterIngestState?.entries || []).find((entry) => entry.type === "公司" && namesMatch(entry.title, companyName));
    if (publishedEntry) {
      setActiveConversation(event, publishedEntry);
      return { ok: true, entry: publishedEntry };
    }
    const candidates = (afterIngestState?.drafts || [])
      .filter((draft) => !beforeDraftIds.has(draft.id))
      .filter((draft) => draft.type === "公司")
      .filter((draft) => namesMatch(draft.title, companyName))
      .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    const draft = candidates[0] || (afterIngestState?.drafts || []).find((item) => !beforeDraftIds.has(item.id));
    if (!draft) return Result.fail("已完成检索，但没有生成可发布草稿");

    if (entryWorkflowService.autoFixDraft) {
      await entryWorkflowService.autoFixDraft({ draftId: draft.id, actor: "飞书自动建档" });
    }
    const approveResult = await entryWorkflowService.approveDraft({
      draftId: draft.id,
      reviewer: "飞书自动建档"
    });
    if (!approveResult?.ok) return Result.fail(approveResult?.error || "自动发布失败");
    const finalState = readConnectorState ? await readConnectorState("feishu.company_auto_create.after_approve", { companyName }) : approveResult.state;
    const entry = (finalState?.entries || []).find((item) => item.id === approveResult.entryId)
      || (finalState?.entries || []).find((item) => item.type === "公司" && namesMatch(item.title, companyName));
    if (!entry) return Result.fail("已发布，但没有找到发布后的公司条目");
    setActiveConversation(event, entry);
    return { ok: true, entry };
  }

  return {
    handleCompanyCreationConfirmation,
    handleCompanyFieldQuestion,
    handleCompanyIntroQuery
  };
}

function buildCompanyContextReply(entry) {
  return `当前已切换到「${entry.title}」公司对话\n\n${buildCompanyIntroReply(entry)}`;
}

module.exports = { createFeishuCompanyEntryFlowService };
