const {
  extractCompanyQueryCommand,
  extractPlainCompanyQuery,
  extractUrls,
  isCancelText,
  isCreationConfirmation,
  isMaterialIngestConfirmation,
  shouldTreatPendingMaterialReplyAsQuestion
} = require("./text-utils.js");
const { findCompanyRecord } = require("./company-records.js");

async function promptForPendingMaterialCompany(deps, { event, config, transport, parsed = null }) {
  deps.setPendingMaterialIngest(event, parsed, { stage: "confirm_ingest" });
  const files = parsed?.files?.length || parsed?.downloadedFiles?.length || event.files?.length || 0;
  const urls = parsed?.urls?.length || extractUrls(event.text).length || 0;
  const text = [
    "已收到并解析资料。",
    `资料类型：${[files ? `${files} 个附件` : "", urls ? `${urls} 个链接` : ""].filter(Boolean).join("，") || "文本资料"}。`,
    "",
    "是否入库到企业数据？",
    "回复「确认」或「入库」后，我再询问企业名称；回复「取消」则放弃本次资料。"
  ].join("\n");
  const sent = await deps.sendFeishuTextMessage({ event, config, text });
  await deps.audit.record("connector.feishu.material_company.prompt", {
    actor: event.senderName || event.senderId || "飞书",
    messageId: event.messageId,
    transport,
    replied: sent.ok
  });
  return { ok: true, pendingCompany: true, replied: sent.ok, error: sent.error || "" };
}

async function routePendingMaterialIntent(deps, { event, config, transport }) {
  if (!deps.intentRouterService?.classifyMessage) return null;
  const context = deps.getActiveConversation(event);
  const routed = await deps.intentRouterService.classifyMessage({
    event,
    activeConversation: context,
    pending: { creation: Boolean(deps.getPendingCreation(event)), material: true }
  });
  if (!routed?.ok || routed.intent === "unknown") return null;
  await deps.audit.record("connector.feishu.pending_intent.routed", {
    actor: event.senderName || event.senderId || "飞书",
    messageId: event.messageId,
    transport,
    intent: routed.intent,
    confidence: routed.confidence,
    companyName: routed.companyName || ""
  });
  if (routed.intent === "active_company_question") {
    deps.clearPendingMaterialIngest(event);
    const questionEvent = { ...event, text: routed.question || event.text };
    const result = context?.entryId
      ? await deps.handleActiveCompanyQuestion({ event: questionEvent, config, transport })
      : await deps.handleMissingActiveCompanyPrompt({ event: questionEvent, config, transport });
    return { handled: true, result };
  }
  if (routed.intent === "company_field_question" && routed.companyName) {
    deps.clearPendingMaterialIngest(event);
    const result = await deps.handleCompanyFieldQuestion({
      event, config, transport, companyName: routed.companyName, question: routed.question || event.text
    });
    return { handled: true, result };
  }
  if (["company_lookup", "ingest_material"].includes(routed.intent) && routed.companyName) {
    return { handled: false, companyName: routed.companyName };
  }
  return null;
}

function createFeishuPendingMaterialFlowService({
  acceptIngest,
  audit,
  buildIngestPayloadFromEvent,
  clearPendingMaterialIngest,
  getActiveConversation,
  getPendingCreation,
  getPendingMaterialIngest,
  handleActiveCompanyQuestion,
  handleCompanyFieldQuestion,
  handleMissingActiveCompanyPrompt,
  intentRouterService = null,
  readConnectorState,
  sendFeishuTextMessage,
  setPendingMaterialIngest,
  updatePendingMaterialIngest
}) {
  const flowDeps = {
    audit, clearPendingMaterialIngest, getActiveConversation, getPendingCreation,
    handleActiveCompanyQuestion, handleCompanyFieldQuestion, handleMissingActiveCompanyPrompt,
    intentRouterService, sendFeishuTextMessage, setPendingMaterialIngest
  };
  const handlePendingMaterialCompanyPrompt = (args) => promptForPendingMaterialCompany(flowDeps, args);
  const routePendingMaterialReply = (args) => routePendingMaterialIntent(flowDeps, args);

  async function resolvePendingConfirmationIntent({ event, transport, pending }) {
    if (isCancelText(event.text)) return { intent: "cancel", source: "deterministic", confidence: 1 };
    if (isCreationConfirmation(event.text) || isMaterialIngestConfirmation(event.text)) {
      return { intent: "confirm", source: "deterministic", confidence: 1 };
    }
    if (!intentRouterService?.classifyMessage) return { intent: "unknown", source: "none", confidence: 0 };
    const routed = await intentRouterService.classifyMessage({
      event,
      activeConversation: getActiveConversation(event),
      pending: pending || {}
    });
    if (!routed?.ok) return { intent: "unknown", source: "llm", confidence: 0, error: routed?.error || routed?.reason || "" };
    await audit.record("connector.feishu.confirmation_intent.routed", {
      actor: event.senderName || event.senderId || "飞书",
      messageId: event.messageId,
      transport,
      intent: routed.intent,
      confidence: routed.confidence,
      pending
    });
    if (routed.intent === "cancel") return { intent: "cancel", source: routed.source || "llm", confidence: routed.confidence };
    if (["confirm", "create_company", "ingest_material"].includes(routed.intent)) {
      return { intent: "confirm", source: routed.source || "llm", confidence: routed.confidence, companyName: routed.companyName || "" };
    }
    if (routed.intent === "company_lookup" && routed.companyName) {
      return { intent: "unknown", source: routed.source || "llm", confidence: routed.confidence || 0, companyName: routed.companyName };
    }
    return { intent: "unknown", source: routed.source || "llm", confidence: routed.confidence || 0 };
  }

  async function handlePendingMaterialCompanySelection({ event, config, transport }) {
    const pending = getPendingMaterialIngest(event);
    if (!pending?.event) return null;
    if (pending.event?.messageId && pending.event.messageId === event.messageId) {
      clearPendingMaterialIngest(event);
      return null;
    }
    if ((event.files || []).length || extractUrls(event.text).length) {
      clearPendingMaterialIngest(event);
      return null;
    }

    const stage = pending.stage || "ask_company";
    if (isCancelText(event.text)) {
      clearPendingMaterialIngest(event);
      const sent = await sendFeishuTextMessage({ event, config, text: "已取消本次资料入库。" });
      return { ok: true, pendingMaterialCancelled: true, replied: sent.ok, error: sent.error || "" };
    }
    if (stage === "confirm_ingest") {
      return handlePendingMaterialConfirmIngest({ event, config, transport, pending, stage });
    }
    if (stage === "confirm_create") {
      return handlePendingMaterialConfirmCreate({ event, config, transport, pending, stage });
    }

    const resolvedCompany = await resolvePendingMaterialCompanyName({ event, config, transport, pending });
    if (resolvedCompany?.handled) return resolvedCompany.result;
    const companyQuery = resolvedCompany?.companyName || "";

    if (!companyQuery && !intentRouterService?.classifyMessage && !isCreationConfirmation(event.text) && shouldTreatPendingMaterialReplyAsQuestion(event)) {
      clearPendingMaterialIngest(event);
      return handleMissingActiveCompanyPrompt({ event, config, transport });
    }

    if (!companyQuery) return null;

    return submitPendingMaterialForCompany({ event, config, transport, pending, companyQuery });
  }

  async function handlePendingMaterialConfirmIngest({ event, config, transport, pending, stage }) {
    const confirmation = await resolvePendingConfirmationIntent({
      event,
      transport,
      pending: { creation: Boolean(getPendingCreation(event)), material: true, stage }
    });
    if (confirmation.intent === "cancel") {
      clearPendingMaterialIngest(event);
      const sent = await sendFeishuTextMessage({ event, config, text: "已取消本次资料入库。" });
      return { ok: true, pendingMaterialCancelled: true, replied: sent.ok, error: sent.error || "" };
    }
    if (confirmation.companyName) {
      updatePendingMaterialIngest(event, { stage: "ask_company" });
      return submitPendingMaterialForCompany({
        event,
        config,
        transport,
        pending: { ...pending, stage: "ask_company" },
        companyQuery: confirmation.companyName
      });
    }
    if (confirmation.intent === "confirm") {
      updatePendingMaterialIngest(event, { stage: "ask_company" });
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: "请回复企业名称。可以直接发公司名，也可以回复「公司：公司名」。"
      });
      return { ok: true, pendingMaterialConfirmed: true, askCompany: true, replied: sent.ok, error: sent.error || "" };
    }
    const directCompanyQuery = await resolvePendingMaterialCompanyName({ event, config, transport, pending });
    if (directCompanyQuery?.handled) return directCompanyQuery.result;
    if (directCompanyQuery?.companyName) {
      updatePendingMaterialIngest(event, { stage: "ask_company" });
      return submitPendingMaterialForCompany({
        event,
        config,
        transport,
        pending: { ...pending, stage: "ask_company" },
        companyQuery: directCompanyQuery.companyName
      });
    }
    return null;
  }

  async function handlePendingMaterialConfirmCreate({ event, config, transport, pending, stage }) {
    const confirmation = await resolvePendingConfirmationIntent({
      event,
      transport,
      pending: { creation: Boolean(getPendingCreation(event)), material: true, stage }
    });
    if (confirmation.intent === "cancel") {
      clearPendingMaterialIngest(event);
      const sent = await sendFeishuTextMessage({ event, config, text: "已取消本次资料入库。" });
      return { ok: true, pendingMaterialCancelled: true, replied: sent.ok, error: sent.error || "" };
    }
    if (confirmation.intent !== "confirm") return null;
    const companyName = pending.companyName || pending.suggestedCompanyName || "";
    if (!companyName) return null;
    return submitPendingMaterialForCompany({
      event,
      config,
      transport,
      pending,
      companyQuery: companyName,
      forceCreate: true
    });
  }

  async function resolvePendingMaterialCompanyName({ event, config, transport, pending }) {
    const explicitCompanyName = extractCompanyQueryCommand(event);
    if (explicitCompanyName) return { companyName: explicitCompanyName, source: "explicit" };
    const localCompanyName = await resolveLocalExistingCompanyName(event);
    if (localCompanyName) return { companyName: localCompanyName, source: "local" };
    const routedPending = await routePendingMaterialReply({ event, config, transport, pending });
    if (routedPending?.handled) return routedPending;
    if (routedPending?.companyName) return { companyName: routedPending.companyName, source: "agentic" };
    return { companyName: "" };
  }

  async function resolveLocalExistingCompanyName(event) {
    if (!readConnectorState) return "";
    const candidate = extractPlainCompanyQuery(event);
    if (!candidate) return "";
    const state = await readConnectorState("feishu.company.local_lookup", { candidate });
    const record = findCompanyRecord(state, candidate);
    return record?.item?.title || "";
  }

  async function submitPendingMaterialForCompany({ event, config, transport, pending, companyQuery, forceCreate = false }) {
    let companyName = companyQuery;
    let existingRecord = null;
    if (readConnectorState) {
      const state = await readConnectorState("feishu.pending_material.company_lookup", { companyQuery });
      existingRecord = findCompanyRecord(state, companyQuery);
      if (existingRecord?.item?.title) companyName = existingRecord.item.title;
    }

    if (!existingRecord && !forceCreate) {
      updatePendingMaterialIngest(event, { stage: "confirm_create", companyName });
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: `没有在企业数据里找到「${companyName}」。是否创建新公司并入库刚才的资料？\n\n回复「确认」创建；回复「取消」放弃。`
      });
      return { ok: true, pendingCreateCompany: true, companyName, replied: sent.ok, error: sent.error || "" };
    }
    const parsed = await buildIngestPayloadFromEvent(pending.event, config, { companyName, confirmed: true, downloadedFiles: pending.downloadedFiles || pending.event?.cachedFiles || [] });
    if (!parsed.ok) {
      return handlePendingMaterialCompanyPrompt({ event, config, transport, parsed });
    }
    clearPendingMaterialIngest(event);
    const accepted = await acceptIngest({ event: pending.event, parsed, transport });
    const sent = await sendFeishuTextMessage({
      event,
      config,
      text: existingRecord
        ? `已将刚才的资料提交到「${companyName}」入库处理，会追加到现有企业数据。处理完成后会发送详情 PDF。`
        : `已按「${companyName}」创建新公司入库任务。处理完成后会生成公司档案并发送详情 PDF。`
    });
    return {
      ...accepted,
      pendingCompanyResolved: true,
      companyName,
      replied: sent.ok,
      replyError: sent.error || ""
    };
  }

  return {
    handlePendingMaterialCompanyPrompt,
    handlePendingMaterialCompanySelection,
    resolvePendingConfirmationIntent
  };
}

module.exports = { createFeishuPendingMaterialFlowService };
