function createFeishuSelectionHandler({
  appendAuditEvent = async () => {},
  findCompanyRecordByName = null,
  getLastSelectionList,
  rememberConversationMessage,
  sendFeishuTextMessage,
  setLastSelectionList,
  handleCompanyIntroQuery
}) {
  async function handleSelectionReply({ event, config, transport }) {
    const selectedNo = parseSelectionNumber(event.text);
    if (!selectedNo) return null;
    const list = getLastSelectionList(event);
    const item = list?.items?.[selectedNo - 1];
    if (!item) {
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: "没有找到最近可选择的列表，或该编号已过期。请先重新发送列表类问题，例如「最新融资公司」。"
      });
      await appendAuditEvent("connector.feishu.selection_reply.miss", {
        actor: event.senderName || event.senderId || "飞书",
        messageId: event.messageId,
        transport,
        selectedNo,
        hasList: Boolean(list?.items?.length),
        replied: sent.ok
      });
      return { ok: true, selection: true, missed: true, selectedNo, replied: sent.ok, error: sent.error || "" };
    }

    const companyName = item.companyName || item.title || "";
    if ((item.entryId || companyName) && findCompanyRecordByName) {
      const record = await findCompanyRecordByName({ entryId: item.entryId || "", companyName });
      if (record) {
        return handleCompanyIntroQuery({ event, config, transport, companyName, record });
      }
    }
    const answer = formatSelectionItemDetail(item, selectedNo, list);
    const sent = await sendFeishuTextMessage({ event, config, text: answer });
    rememberConversationMessage(event, "assistant", answer);
    await appendAuditEvent("connector.feishu.selection_reply", {
      actor: event.senderName || event.senderId || "飞书",
      messageId: event.messageId,
      transport,
      selectedNo,
      companyName,
      listKind: list.kind || "",
      replied: sent.ok
    });
    return { ok: true, selection: true, selectedNo, companyName, replied: sent.ok, error: sent.error || "" };
  }

  function rememberQaSelectionList(event, result = {}) {
    const items = buildSelectionItemsFromQaResult(result);
    if (!items.length) return;
    setLastSelectionList(event, items, {
      kind: result.engine === "financing-radar" ? "financing-radar" : "qa-list",
      title: result.engine === "financing-radar" ? "最近融资公司" : "问答列表"
    });
  }

  return { handleSelectionReply, rememberQaSelectionList };
}

function parseSelectionNumber(text) {
  const value = String(text || "").trim();
  const match = value.match(/^(?:第\s*)?([1-9]\d{0,2})(?:\s*(?:个|条|项|\.|。))?$/);
  return match ? Number(match[1]) : 0;
}

function buildSelectionItemsFromQaResult(result = {}) {
  const contexts = Array.isArray(result.contexts) ? result.contexts : [];
  if (!contexts.length) return [];
  return contexts
    .map((context, index) => ({
      no: index + 1,
      entryId: String(context.entryId || context.id || "").trim(),
      companyName: String(context.entryTitle || context.title || "").trim(),
      sourceTitle: String(context.sourceTitle || "").trim(),
      sourceId: String(context.sourceId || "").trim(),
      sourceType: String(context.sourceType || "").trim(),
      text: String(context.text || "").trim()
    }))
    .filter((item) => item.companyName);
}

function formatSelectionItemDetail(item = {}, selectedNo = 0, list = {}) {
  const lines = [
    `【Wiki机器人 · ${list.kind === "financing-radar" ? "融资雷达" : "问答"}】`,
    "",
    `${selectedNo}. ${item.companyName || "未命名公司"}`,
    item.sourceTitle ? `来源：${item.sourceTitle}` : "",
    item.text ? `\n${item.text}` : ""
  ].filter(Boolean);
  return lines.join("\n");
}

module.exports = {
  buildSelectionItemsFromQaResult,
  createFeishuSelectionHandler,
  formatSelectionItemDetail,
  parseSelectionNumber
};
