const { Result } = require("../../shared/result.js");
const { parseJsonObject, executeModelRequest } = require("../../ai/model-execution-public.js");
const { companyAliasCandidates, normalizeHintText } = require("../../shared-company/company-alias-utils.js");

const INTENT_SCHEMA = {
  intents: [
    "company_lookup",
    "company_field_question",
    "active_company_question",
    "ingest_material",
    "create_company",
    "confirm",
    "cancel",
    "unknown"
  ]
};

function createFeishuIntentRouterService({
  getModelConfig,
  appendAuditEvent,
  readCompanyHints = null,
  fetchImpl = globalThis.fetch,
  signalWithTimeout = null,
  now = () => new Date().toISOString(),
  intentModelConfig = null
}) {
  async function classifyMessage({ event, activeConversation = null, pending = {} } = {}) {
    const text = String(event?.text || "").trim();
    const fileNames = getEventFileNames(event);
    if (!shouldClassify(event)) return { ok: false, skipped: true, reason: "not-classifiable" };
    const config = typeof intentModelConfig === "function"
      ? intentModelConfig()
      : (intentModelConfig || getModelConfig?.() || {});
    const apiKey = config.apiKey || "";
    if (!apiKey || !fetchImpl) return { ok: false, skipped: true, reason: "intent-model-not-configured" };
    const modelConfig = {
      ...config,
      model: config.model || "deepseek-chat",
      baseUrl: String(config.baseUrl || "https://api.deepseek.com").replace(/\/+$/, "")
    };
    const hintText = [text, ...fileNames].filter(Boolean).join("\n");
    const companyHints = readCompanyHints ? (await readCompanyHints({ text: hintText, event, fileNames }) || []).slice(0, 30) : [];
    try {
      const auditMeta = { messageId: event?.messageId || "", actor: event?.senderName || event?.senderId || "飞书" };
      const execution = await executeModelRequest({
        config: modelConfig,
        apiKey,
        label: "飞书意图识别",
        operation: "feishu_intent_classification",
        temperature: 0,
        responseFormat: { type: "json_object" },
        messages: [
            { role: "system", content: buildIntentSystemPrompt() },
            { role: "user", content: buildIntentUserPrompt({ text, fileNames, activeConversation, pending, companyHints }) }
        ],
        timeoutMs: 12000,
        signalWithTimeout: signalWithTimeout || undefined,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        auditMeta,
        usage: { type: "飞书意图", meta: auditMeta },
        httpErrorLabel: "Intent model",
        parseResponse: (payload) => normalizeIntentResult(
          parseJsonObject(payload.choices?.[0]?.message?.content || "{}")
        )
      });
      const parsed = execution.value;
      await appendAuditEvent?.("connector.feishu.intent.classified", {
        actor: event?.senderName || event?.senderId || "飞书",
        messageId: event?.messageId || "",
        intent: parsed.intent,
        confidence: parsed.confidence,
        companyName: parsed.companyName || "",
        source: "llm",
        model: modelConfig.model,
        at: now()
      });
      return { ok: true, ...parsed, source: "llm" };
    } catch (error) {
      await appendAuditEvent?.("connector.feishu.intent.failed", {
        actor: event?.senderName || event?.senderId || "飞书",
        messageId: event?.messageId || "",
        reason: error?.message || String(error || "unknown")
      });
      return Result.fail(error?.message || String(error || "unknown"));
    }
  }

  return { classifyMessage };
}

function shouldClassify(event) {
  const text = String(event?.text || "").trim();
  const fileNames = getEventFileNames(event);
  if ((!text && !fileNames.length) || text.length > 500) return false;
  if (/https?:\/\//i.test(text)) return false;
  if (/^入库\b/.test(text) && /[\n\r]/.test(text)) return false;
  if (text === "调通测试") return false;
  return true;
}

function getEventFileNames(event) {
  return (event?.files || []).map((file) => String(file?.filename || file?.fileKey || "").trim()).filter(Boolean);
}

function buildIntentSystemPrompt() {
  return [
    "你是企业 Wiki 飞书机器人的意图分类器，只输出 JSON。",
    "不要回答事实问题，不要编造公司信息，只判断用户要系统做什么。",
    "允许的 intent: " + INTENT_SCHEMA.intents.join(", ") + ".",
    "字段：intent, confidence(0-1), companyName, question, reason。",
    "company_lookup：用户只是在切换/查询某家公司档案。",
    "company_field_question：用户问某家公司某个字段或问题，例如 星辰天合 CEO、川土微融资。",
    "active_company_question：用户没有明确公司，但在问当前上下文公司的字段或问题，例如 CEO、融资、客户有哪些。",
    "ingest_material：用户要求入库/整理资料，但没有附件或链接时也可以识别。",
    "create_company：用户要求新建公司档案。",
    "confirm：用户表示确认/同意。",
    "cancel：用户表示取消/不用/否定/放弃。",
    "unknown：无法稳定判断。",
    "规则迁移：以前代码里的意图判断现在统一交给你执行。",
    "单行 公司：星辰天合、#公司 星辰天合、星辰天合 这类是 company_lookup。",
    "列出星辰天合的股东、星辰天合 CEO是谁、川土微融资、XSKY 客户有哪些 这类包含公司名和字段/问题的是 company_field_question。",
    "CEO、股东、融资、客户、竞品、风险、营收、估值 这类没有公司名但有当前公司上下文的是 active_company_question。",
    "确认、好的、可以、建立、确立、继续、没问题、就这样 等表示确认的是 confirm；如果同时有新建公司语义，按 create_company。",
    "取消、不用、不要、否、算了、先不 等表示取消的是 cancel。",
    "整理这份资料、帮我入库、更新到某公司、带文件的消息 是 ingest_material；文件归属公司可根据 message、files 文件名、knownCompanies 判断。",
    "如果文件名或消息文本命中 knownCompanies 的 title/aliases，输出 ingest_material，并把 companyName 设为规范 title。",
    "新建星辰天合档案、创建某公司 是 create_company。",
    "公司名必须尽量匹配 knownCompanies 里的 title 或 aliases；命中别名时 companyName 输出规范 title。",
    "confidence 低于 0.7 时使用 unknown。"
  ].join("\n");
}

function buildIntentUserPrompt({ text, fileNames = [], activeConversation, pending, companyHints }) {
  return JSON.stringify({
    message: text,
    files: fileNames,
    activeConversation: activeConversation || null,
    pending: pending || {},
    knownCompanies: companyHints
  }, null, 2);
}

function normalizeIntentResult(value) {
  const intent = INTENT_SCHEMA.intents.includes(value?.intent) ? value.intent : "unknown";
  const confidence = Math.max(0, Math.min(1, Number(value?.confidence || 0)));
  if (confidence < 0.7) return { intent: "unknown", confidence, companyName: "", question: "", reason: String(value?.reason || "low-confidence") };
  return {
    intent,
    confidence,
    companyName: String(value?.companyName || "").trim(),
    question: String(value?.question || "").trim(),
    reason: String(value?.reason || "").trim()
  };
}

function buildCompanyHints(state, text) {
  const records = [
    ...(state?.entries || []).filter((item) => item.type === "公司" && item.status === "已发布"),
    ...(state?.drafts || []).filter((item) => item.type === "公司")
  ];
  const query = normalizeHintText(text);
  return records
    .map((record) => ({ title: record.title, aliases: companyAliasCandidates(record), score: scoreHintRecord(record, query) }))
    .filter((item) => item.title)
    .sort((a, b) => b.score - a.score || String(a.title).localeCompare(String(b.title), "zh-Hans-CN"))
    .slice(0, 50)
    .map((item) => ({ title: item.title, aliases: item.aliases.slice(0, 8) }));
}

function scoreHintRecord(record, query) {
  const aliases = companyAliasCandidates(record).map(normalizeHintText).filter(Boolean);
  if (!query) return 0;
  return aliases.reduce((score, alias) => {
    if (query.includes(alias) || alias.includes(query)) return Math.max(score, 100 + alias.length);
    return score;
  }, 0);
}

module.exports = {
  createFeishuIntentRouterService,
  shouldClassify,
  normalizeIntentResult,
  buildCompanyHints
};

function modelRequestUrl(config = {}) {
  const url = String(config.baseUrl || "https://api.deepseek.com/chat/completions").replace(/\/+$/, "");
  return /\/chat\/completions(?:\?.*)?$/.test(url) ? url : `${url}/chat/completions`;
}
