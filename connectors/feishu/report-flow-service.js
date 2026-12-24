const {
  formatIndustryReportSearchReply,
  formatReportTypePrompt,
  getReportTemplateByKey,
  normalizeReportSearchText,
  parseReportTemplateSelection,
  searchIndustryReports
} = require("./report-search.js");
const {
  isCancelText,
  isCreationConfirmation,
  isMaterialIngestConfirmation,
  sanitizeJobId
} = require("./text-utils.js");
const { findIndustryReportById } = require("./company-records.js");

function createFeishuReportFlowService({
  audit,
  clearPendingReportCreation,
  getLastSelectionList,
  getPendingReportCreation,
  ingestService,
  readConnectorState,
  sendEntryPdfMessage,
  sendFeishuTextMessage,
  setActiveConversation,
  setLastSelectionList,
  setPendingReportCreation,
  startBackgroundJob,
  updatePendingReportCreation
}) {
  async function handleReportSlashCommand({ event, config, transport, command }) {
    if (!readConnectorState) {
      const sent = await sendFeishuTextMessage({ event, config, text: "行业 report 检索服务未启用，暂时不能查询报告。" });
      return { ok: true, command: true, report: true, replied: sent.ok, error: sent.error || "" };
    }
    if (command.action === "help") {
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: "用法：/rep 关键词 检索行业 report；/rep 编号 发送 PDF 并切换到该 report 问答；/rep create 报告名 创建 report。/report 同样可用。"
      });
      return { ok: true, command: true, report: true, help: true, replied: sent.ok, error: sent.error || "" };
    }
    if (command.action === "create") {
      setPendingReportCreation(event, { title: command.title, stage: "select_type" });
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: formatReportTypePrompt(command.title)
      });
      await audit.record("connector.feishu.report_create.prompt_type", {
        actor: event.senderName || event.senderId || "飞书",
        title: command.title,
        messageId: event.messageId,
        transport,
        replied: sent.ok
      });
      return { ok: true, command: true, report: true, create: true, stage: "select_type", title: command.title, replied: sent.ok, error: sent.error || "" };
    }
    if (command.action === "search") {
      const state = await readConnectorState("feishu.report.search", { query: command.query });
      const reports = searchIndustryReports(state, command.query).slice(0, 10);
      if (!reports.length) {
        const sent = await sendFeishuTextMessage({ event, config, text: `没有找到与「${command.query}」相关的行业 report。` });
        await audit.record("connector.feishu.report_search.empty", {
          actor: event.senderName || event.senderId || "飞书",
          query: command.query,
          messageId: event.messageId,
          transport,
          replied: sent.ok
        });
        return { ok: true, command: true, report: true, query: command.query, found: false, replied: sent.ok, error: sent.error || "" };
      }
      setLastSelectionList(event, reports.map((entry, index) => ({
        no: index + 1,
        entryId: entry.id,
        title: entry.title,
        companyName: entry.title,
        type: "行业",
        summary: entry.summary || ""
      })), { kind: "industry-report", title: `行业 report：${command.query}` });
      const text = formatIndustryReportSearchReply(command.query, reports);
      const sent = await sendFeishuTextMessage({ event, config, text });
      await audit.record("connector.feishu.report_search", {
        actor: event.senderName || event.senderId || "飞书",
        query: command.query,
        messageId: event.messageId,
        transport,
        results: reports.length,
        replied: sent.ok
      });
      return { ok: true, command: true, report: true, query: command.query, found: true, results: reports.length, replied: sent.ok, error: sent.error || "" };
    }
    if (command.action === "select") {
      const list = getLastSelectionList(event);
      const item = list?.kind === "industry-report" ? list.items?.[command.index - 1] : null;
      if (!item?.entryId) {
        const sent = await sendFeishuTextMessage({
          event,
          config,
          text: "没有找到最近可选择的 report 列表，或该编号已过期。请先发送「/rep 关键词」检索。"
        });
        return { ok: true, command: true, report: true, selectedNo: command.index, missed: true, replied: sent.ok, error: sent.error || "" };
      }
      const state = await readConnectorState("feishu.report.select", { entryId: item.entryId, selectedNo: command.index });
      const entry = findIndustryReportById(state, item.entryId);
      if (!entry) {
        const sent = await sendFeishuTextMessage({ event, config, text: `没有找到 R${command.index} 对应的行业 report，可能已被删除或未发布。` });
        return { ok: true, command: true, report: true, selectedNo: command.index, missingReport: true, replied: sent.ok, error: sent.error || "" };
      }
      setActiveConversation(event, entry);
      const text = `当前已切换到「${entry.title}」report 问答。正在发送 PDF，之后可直接追问该 report 内容。`;
      const sent = await sendFeishuTextMessage({ event, config, text });
      const pdfSent = await sendEntryPdfMessage({ event, config, entry, transport });
      await audit.record("connector.feishu.report_select", {
        actor: event.senderName || event.senderId || "飞书",
        reportTitle: entry.title,
        entryId: entry.id,
        selectedNo: command.index,
        messageId: event.messageId,
        transport,
        replied: sent.ok,
        pdfSent: Boolean(pdfSent?.ok),
        pdfError: pdfSent?.error || ""
      });
      return { ok: true, command: true, report: true, selectedNo: command.index, entryId: entry.id, title: entry.title, replied: sent.ok, pdfSent: Boolean(pdfSent?.ok), error: sent.error || pdfSent?.error || "" };
    }
    return null;
  }

  async function handlePendingReportCreationReply({ event, config, transport }) {
    const pending = getPendingReportCreation(event);
    if (!pending?.title) return null;
    if (pending.messageId && pending.messageId === event.messageId) return null;
    if (isCancelText(event.text)) {
      clearPendingReportCreation(event);
      const sent = await sendFeishuTextMessage({ event, config, text: `已取消创建「${pending.title}」report。` });
      return { ok: true, report: true, create: true, cancelled: true, replied: sent.ok, error: sent.error || "" };
    }
    if (pending.stage === "select_type") {
      const template = parseReportTemplateSelection(event.text);
      if (!template) {
        const sent = await sendFeishuTextMessage({
          event,
          config,
          text: `没有识别报告类型。\n\n${formatReportTypePrompt(pending.title)}`
        });
        return { ok: true, report: true, create: true, stage: "select_type", invalidType: true, replied: sent.ok, error: sent.error || "" };
      }
      updatePendingReportCreation(event, { stage: "confirm", researchTemplate: template.key });
      const sent = await sendFeishuTextMessage({
        event,
        config,
        text: `将创建「${pending.title}」${template.label} report。\n\n回复「确认」开始生成；回复「取消」放弃。`
      });
      return { ok: true, report: true, create: true, stage: "confirm", title: pending.title, researchTemplate: template.key, replied: sent.ok, error: sent.error || "" };
    }
    if (pending.stage === "confirm") {
      if (!isCreationConfirmation(event.text) && !isMaterialIngestConfirmation(event.text)) return null;
      clearPendingReportCreation(event);
      return startReportCreationJob({ event, config, transport, pending });
    }
    return null;
  }

  async function startReportCreationJob({ event, config, transport, pending }) {
    const template = getReportTemplateByKey(pending.researchTemplate);
    const title = pending.title;
    const jobId = `job_feishu_report_${sanitizeJobId(`${event.messageId}_${title}_${template.key}`)}`;
    const payload = {
      entryType: "行业",
      entryName: title,
      companyName: "",
      uploader: event.senderName || event.senderId || "飞书",
      actor: event.senderName || event.senderId || "飞书",
      channel: "飞书",
      sourceType: "飞书行业 report 创建",
      researchTemplate: template.key,
      background: true,
      jobId
    };
    const accepted = startBackgroundJob(jobId, async (context = {}) => {
      await audit.record("connector.feishu.report_create.start", {
        actor: event.senderName || event.senderId || "飞书",
        title,
        researchTemplate: template.key,
        messageId: event.messageId,
        transport,
        jobId
      });
      let result;
      try {
        result = await ingestService.ingestMaterials(payload, context);
      } catch (error) {
        result = { ok: false, error: error?.message || String(error) };
      }
      const entry = result?.ok ? await resolveCreatedIndustryReportEntry(result, title) : null;
      if (entry) setActiveConversation(event, entry);
      const text = result?.ok
        ? (entry
            ? `「${entry.title}」${template.label} report 已生成并切换到当前 report 问答。`
            : `「${title}」${template.label} report 已生成，但没有找到发布后的 report 条目。`)
        : `「${title}」${template.label} report 生成失败：${result?.error || "未知错误"}`;
      const sent = await sendFeishuTextMessage({ event, config, text });
      const pdfSent = entry
        ? await sendEntryPdfMessage({ event, config, entry, transport })
        : { ok: false, skipped: true, error: "" };
      await audit.record(result?.ok ? "connector.feishu.report_create.done" : "connector.feishu.report_create.failed", {
        actor: event.senderName || event.senderId || "飞书",
        title,
        researchTemplate: template.key,
        entryId: entry?.id || result?.entryId || "",
        messageId: event.messageId,
        transport,
        jobId,
        error: result?.error || "",
        replied: sent.ok,
        pdfSent: Boolean(pdfSent?.ok),
        pdfError: pdfSent?.error || ""
      });
      return { ...result, entryId: entry?.id || result?.entryId || "", replied: sent.ok, pdfSent: Boolean(pdfSent?.ok), pdfError: pdfSent?.error || "" };
    }, {
      type: "ingest-materials",
      payload
    });
    const sent = await sendFeishuTextMessage({
      event,
      config,
      text: `已开始生成「${title}」${template.label} report。完成后会发送 PDF，并切换到该 report 问答。`
    });
    return { ok: true, report: true, create: true, accepted: true, jobId: accepted.jobId, duplicate: Boolean(accepted.duplicate), title, researchTemplate: template.key, replied: sent.ok, error: sent.error || "" };
  }

  async function resolveCreatedIndustryReportEntry(result = {}, title = "") {
    const state = readConnectorState ? await readConnectorState("feishu.report_create.after_ingest", { entryId: result.entryId || "", title }) : result.state;
    return findIndustryReportById(state, result.entryId)
      || searchIndustryReports(state, title).find((entry) => normalizeReportSearchText(entry.title) === normalizeReportSearchText(title))
      || searchIndustryReports(state, title)[0]
      || null;
  }

  return {
    handlePendingReportCreationReply,
    handleReportSlashCommand
  };
}

module.exports = { createFeishuReportFlowService };
