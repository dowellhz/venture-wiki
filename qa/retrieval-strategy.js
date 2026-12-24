const { inferContextSourceType } = require("./result-finalizer.js");
const {
  CITATION_PROVENANCE_INTENT
} = require("./citation-provenance-policy.js");

const QA_INTENT_RULES = [
  {
    intent: CITATION_PROVENANCE_INTENT,
    label: "引用溯源",
    triggers: /(?:引用|资料|數據|数据|结论|結論|数字|數字|说法|說法|信息).{0,8}(?:来源|來源|出处|出處|依据|依據)|(?:来源|來源|出处|出處|依据|依據).{0,8}(?:是什么|是什麼|在哪|链接|鏈接)|怎么得出|怎麼得出|如何得出|依据什么|依據什麼/i,
    keywords: ["引用来源", "外部来源", "原始出处", "证据"],
    expected: ["可核验外部证据"],
    sourcePriority: ["web", "uploaded", "archive", "vector"]
  },
  { intent: "directors", label: "董事/高管", triggers: /董事|董監|董监|高管|管理層|管理层|CEO|负责人|總經理|总经理/i, keywords: ["董事", "高管", "管理层", "CEO", "负责人"], expected: ["董事或高管姓名", "职务或身份"], sourcePriority: ["uploaded", "archive", "vector", "wiki", "web"] },
  { intent: "shareholders", label: "股东/持股", triggers: /股东|股東|持股|股份|控股|实控人|實控人/i, keywords: ["股东", "持股", "股份", "控股股东", "实控人"], expected: ["股东名称", "持股或股份证据"], sourcePriority: ["uploaded", "archive", "vector", "wiki", "web"] },
  { intent: "financing", label: "融资/投资人", triggers: /融资|融資|投资|投資|投资人|投資人|投资者|投資者|最早|首次|pre-?a|a轮|a輪|编纂前|編纂前/i, keywords: ["融资", "投资人", "投资者", "首次投资", "编纂前投资者"], expected: ["融资轮次或时间", "投资方名称"], sourcePriority: ["uploaded", "archive", "vector", "wiki", "web"] },
  { intent: "financials", label: "财务/经营数据", triggers: /财务|经营|收入|营收|利润|毛利|现金流|订单|GMV|ARR|销售数据/i, keywords: ["财务", "收入", "营收", "利润", "毛利", "订单"], expected: ["财务指标", "时间或期间"], sourcePriority: ["uploaded", "archive", "vector", "wiki", "web"] },
  { intent: "customers", label: "客户/供应商", triggers: /客户|客戶|案例|供应商|供應商|销售客户|主要客户/i, keywords: ["客户", "主要客户", "供应商", "案例", "销售"], expected: ["客户或供应商名称/类型", "业务关系证据"], sourcePriority: ["uploaded", "archive", "vector", "wiki", "web"] },
  { intent: "business", label: "业务/产品", triggers: /业务|產品|产品|服务|技術|技术|平台|系统|项目|机器人|解决方案/i, keywords: ["主营业务", "产品", "服务", "技术", "项目"], expected: ["业务或产品说明"], sourcePriority: ["wiki", "uploaded", "vector", "web", "archive"] },
  { intent: "market", label: "市场/竞争", triggers: /市场|市場|竞争|競爭|竞品|對手|对手|格局|行业/i, keywords: ["市场", "竞争", "竞品", "行业", "格局"], expected: ["市场或竞争证据"], sourcePriority: ["web", "uploaded", "archive", "vector", "wiki"] },
  { intent: "risk", label: "风险/问题", triggers: /风险|風險|问题|問題|挑战|挑戰|不确定|不確定|投诉|失敗|失败/i, keywords: ["风险", "问题", "挑战", "不确定", "投诉"], expected: ["风险或问题描述"], sourcePriority: ["uploaded", "archive", "vector", "web", "wiki"] }
];

const QA_ENTRY_CONTEXT_CACHE_TTL_MS = 10 * 60 * 1000;
const QA_ENTRY_CONTEXT_CACHE_LIMIT = 120;

function buildQaRetrievalStrategy(question) {
  const text = String(question || "");
  const matched = QA_INTENT_RULES.filter((rule) => rule.triggers.test(text));
  const rules = matched.length ? matched : [{ intent: "general", label: "通用", keywords: extractQuestionKeywords(text), expected: ["直接问题证据"], sourcePriority: ["wiki", "uploaded", "vector", "archive", "web"] }];
  const intents = rules.map((rule) => rule.intent);
  const expectedEvidence = Array.from(new Set(rules.flatMap((rule) => rule.expected || []))).slice(0, 8);
  const keywords = Array.from(new Set([...extractQuestionKeywords(text), ...rules.flatMap((rule) => rule.keywords || [])])).slice(0, 48);
  const sourcePriority = Array.from(new Set(rules.flatMap((rule) => rule.sourcePriority || [])));
  return {
    intents,
    labels: rules.map((rule) => rule.label),
    keywords,
    expectedEvidence,
    sourcePriority,
    methods: selectRetrievalMethods(intents),
    minCoverage: expectedEvidence.length > 1 ? 0.66 : 0.5,
    requiresExternalEvidence: intents.includes(CITATION_PROVENANCE_INTENT)
  };
}

function selectRetrievalMethods(intents) {
  const methods = new Set(["vector", "wiki", "sourceKeyword"]);
  if (intents.some((item) => [CITATION_PROVENANCE_INTENT, "directors", "shareholders", "financing", "financials", "customers"].includes(item))) {
    methods.add("section");
    methods.add("archive");
  }
  if (intents.includes("market")) methods.add("web");
  return Array.from(methods);
}

function extractQuestionKeywords(question) {
  return Array.from(new Set(String(question || "")
    .split(/[\s,，。?？:：;；、]+/)
    .map((item) => item.trim())
    .filter((item) => item.length >= 2 && !/^(公司|这个|那个|哪些|什么|多少|有没有|是否)$/.test(item)))).slice(0, 16);
}

function createQaRetrievalTrace(strategy) {
  return {
    strategy: {
      intents: strategy.intents,
      labels: strategy.labels,
      expectedEvidence: strategy.expectedEvidence,
      sourcePriority: strategy.sourcePriority,
      methods: strategy.methods
    },
    queries: [],
    steps: [],
    contexts: []
  };
}

function addRetrievalTraceStep(trace, step) {
  if (!trace) return;
  trace.steps.push({
    at: new Date().toISOString(),
    ...step
  });
}

function addRetrievalTraceQuery(trace, query, reason = "检索") {
  if (!trace || !query) return;
  const value = String(query || "").trim();
  if (!value || trace.queries.some((item) => item.query === value)) return;
  trace.queries.push({ query: value, reason });
}

function buildCoverageQueries(question, audit, strategy) {
  const missing = audit?.missingEvidence || [];
  return missing.slice(0, 3).map((item) => [question, item, ...(strategy.keywords || []).slice(0, 6)].filter(Boolean).join(" "));
}

function buildEntryQaContextCacheKey(entry = {}, retrievalQueries = [], strategy = {}) {
  return [
    entry.id || "",
    entry.updatedAt || entry.createdAt || "",
    (entry.sourceIds || []).join(","),
    (strategy.intents || []).join(","),
    retrievalQueries.join("||")
  ].join("|");
}

function readEntryQaContextCache(cache, key) {
  const item = cache?.get?.(key);
  if (!item) return null;
  if (Date.now() - Number(item.at || 0) > QA_ENTRY_CONTEXT_CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return cloneQaContexts(item.contexts);
}

function writeEntryQaContextCache(cache, key, contexts = []) {
  if (!cache || !key) return;
  cache.set(key, { at: Date.now(), contexts: cloneQaContexts(contexts) });
  while (cache.size > QA_ENTRY_CONTEXT_CACHE_LIMIT) {
    const firstKey = cache.keys().next().value;
    if (!firstKey) break;
    cache.delete(firstKey);
  }
}

function cloneQaContexts(contexts = []) {
  return JSON.parse(JSON.stringify(contexts || []));
}

function inferSourceRecordType(source = {}) {
  const title = String(source.title || source.filename || "");
  const channel = String(source.channel || source.kind || source.type || "");
  if (/上传|upload|file|document|pdf|docx|xlsx|txt|md/i.test([title, channel].join(" "))) return "uploaded";
  if (/网页|web|url|http|www./i.test([title, source.url || "", channel].join(" "))) return "web";
  return "wiki";
}

function inferVectorSourceType(row = {}) {
  const text = [row.source_title, row.trust_priority, row.metadata?.sourceType, row.metadata?.markdownPath].filter(Boolean).join(" ");
  if (/uploaded|上传|.pdf|.docx|.txt|.md/i.test(text)) return "uploaded";
  if (/archive|归档|歸檔/i.test(text)) return "archive";
  if (/web|网页|http|www./i.test(text)) return "web";
  return "vector";
}

function sourcePriorityScore(context, strategy) {
  const priority = strategy?.sourcePriority || [];
  const type = context.sourceType || inferContextSourceType(context);
  const index = priority.indexOf(type);
  return index >= 0 ? (priority.length - index) * 3 : 0;
}

function answerQuestionLocally(contexts) {
  const citations = contexts.slice(0, 3).map((item, index) => ({
    id: `C${index + 1}`,
    title: item.entryTitle,
    sourceId: item.sourceId || "",
    sourceTitle: item.sourceTitle,
    url: item.url || item.sourceUrl || item.href || "",
    markdownPath: item.markdownPath || ""
  }));
  return {
    ok: true,
    engine: "local",
    answer: `基于当前已发布 Wiki，最相关条目是「${contexts[0].entryTitle}」。${contexts[0].text.slice(0, 220)} [C1]`,
    citations
  };
}

function normalizeConversationHistory(value) {
  const items = Array.isArray(value) ? value : [];
  return items.slice(-20).map((item) => ({
    role: item?.role === "assistant" ? "assistant" : "user",
    text: String(item?.text || item?.content || "").replace(/\s+/g, " ").trim().slice(0, 800),
    at: String(item?.at || item?.time || "").trim()
  })).filter((item) => item.text);
}

function formatConversationHistory(history) {
  const items = normalizeConversationHistory(history);
  if (!items.length) return "";
  return [
    "最近对话历史（仅用于理解上下文，不作为事实来源）：",
    ...items.map((item, index) => `${index + 1}. ${item.role === "assistant" ? "助手" : "用户"}：${item.text}`)
  ].join("\n");
}

function dedupeContexts(contexts) {
  const seen = new Set();
  const output = [];
  for (const context of contexts || []) {
    const key = [
      context.sourceId || "",
      context.markdownPath || "",
      context.id || "",
      String(context.text || "").slice(0, 120)
    ].join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(context);
  }
  return output;
}

function firstSourceUrl(source = {}) {
  const pages = Array.isArray(source?.publicPages) ? source.publicPages : [];
  return pages.map((page) => String(page?.url || "").trim()).find((url) => /^https?:\/\//i.test(url))
    || (/^https?:\/\//i.test(String(source?.path || "")) ? String(source.path || "").trim() : "");
}

function normalizeQueryKey(query) {
  return String(query || "").toLowerCase().replace(/\s+/g, "").trim();
}

module.exports = {
  addRetrievalTraceQuery,
  addRetrievalTraceStep,
  answerQuestionLocally,
  buildCoverageQueries,
  buildEntryQaContextCacheKey,
  buildQaRetrievalStrategy,
  cloneQaContexts,
  createQaRetrievalTrace,
  dedupeContexts,
  firstSourceUrl,
  formatConversationHistory,
  inferSourceRecordType,
  inferVectorSourceType,
  normalizeConversationHistory,
  normalizeQueryKey,
  readEntryQaContextCache,
  sourcePriorityScore,
  writeEntryQaContextCache
};
