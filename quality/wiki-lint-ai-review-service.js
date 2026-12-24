"use strict";
const { FACT_REVIEW_DESIGN_VERSION, checkFactReviewRequestSize } = require("./wiki-lint-fact-review-contract.js");

const { normalizeSemanticReviewFindings, semanticReviewInstructions, validateSemanticReviewCoverage, normalizeSemanticReviews } = require("./wiki-lint-semantic-review-contract.js");
const { createModelResultCheckpoint } = require("../ai/public.js");
const { executeModelRequest } = require("../ai/public.js");
const { getRuntimeEnvValue } = require("../shared/runtime-config.js");
const { recordTokenUsage } = require("../shared/token-usage-service.js");

function createWikiLintAiReviewService({
  getModelConfig = () => ({}),
  appendAuditEvent = async () => {},
  fetchImpl = global.fetch,
  signalWithTimeout = defaultSignalWithTimeout,
  timeoutMs = Number(getRuntimeEnvValue("WIKI_LINT_AI_REVIEW_TIMEOUT_MS") || 30000),
  batchSize = Number(getRuntimeEnvValue("WIKI_LINT_AI_REVIEW_BATCH_SIZE") || 8)
} = {}) {
  async function reviewCompanyFactConflicts(items = [], context = {}) {
    const config = getModelConfig(null, "main");
    const apiKey = config.apiKey || getRuntimeEnvValue("DEEPSEEK_API_KEY") || "";
    const input = (items || []).map(normalizeReviewItem).filter((item) => item.entryId && item.sources.length);
    if (!input.length) return [];
    context.signal?.throwIfAborted();
    if (context.modelCallBudget && (input.length !== 1 || typeof context.checkpoint !== "function")) {
      throw new Error("预算内事实审计必须逐条目执行并提供持久化 checkpoint");
    }
    const reviews = [];
    for (let index = 0; index < input.length; index += normalizedBatchSize(batchSize)) {
      const batch = input.slice(index, index + normalizedBatchSize(batchSize));
      const messages = buildReviewMessages(batch);
      const size = checkFactReviewRequestSize(messages);
      if (!size.ok) throw Object.assign(new Error(size.error), { code: size.code });
      const checkpoint = createModelResultCheckpoint({ context, config, messages,
        namespace: "wikiLintFactReview", stage: "reviewed", artifactKey: "reviews",
        designVersion: FACT_REVIEW_DESIGN_VERSION, inputRevisionData: items,
        validate: value => validateReviewCoverage(value, batch)
      });
      const restored = checkpoint?.restore();
      if (restored) { reviews.push(...restored); continue; }
      if ((!apiKey && config.requiresApiKey !== false) || typeof fetchImpl !== "function") {
        if (context.modelCallBudget) throw new Error("事实审计模型配置不可用");
        return [];
      }
      const auditMeta = { count: batch.length };
      const result = await executeModelRequest({
        config,
        apiKey,
        label: "Wiki lint AI fact conflict review",
        operation: "wiki_lint_ai_fact_review",
        messages,
        temperature: 0,
        responseFormat: { type: "json_object" },
        timeoutMs,
        context,
        signalWithTimeout,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        recordUsage: recordTokenUsage,
        auditMeta,
        usage: { type: "Wiki Lint", meta: auditMeta },
        httpErrorLabel: "Wiki lint AI review",
        beforeSuccessSettlement: checkpoint
          ? ({ value }) => checkpoint.save(value).catch(error => {
            throw Object.assign(error, { code: "WIKI_LINT_REVIEW_CHECKPOINT_UNCONFIRMED" });
          })
          : undefined,
        parseResponse: (payload) => {
          const parsed = parseJsonObject(payload.choices?.[0]?.message?.content || "{}");
          validateReviewCoverage(parsed.reviews, batch);
          return normalizeReviews(parsed);
        }
      });
      reviews.push(...result.value);
    }
    return reviews;
  }

  return { reviewCompanyFactConflicts };
}

async function buildAiReviewFindingInputs(state = {}, options = {}) {
  if (!options.aiReviewService?.reviewCompanyFactConflicts) return [];
  if (Array.isArray(options.categories) && options.categories.length && !options.categories.includes("cross_page_contradiction")) return [];
  const entries = Array.isArray(state.entries) ? state.entries : [];
  const sources = Array.isArray(state.sources) ? state.sources : [];
  const sourceById = new Map(sources.map((source) => [source.id, source]));
  const reviewItems = entries
    .filter((entry) => entry?.type === "公司" && entry?.status === "已发布")
    .map((entry) => ({ entry, sources: (entry.sourceIds || []).map((sourceId) => sourceById.get(sourceId)).filter(Boolean) }))
    .filter((item) => item.sources.length)
    .slice(0, normalizeAiReviewLimit(options.aiReviewLimit));
  if (!reviewItems.length) return [];
  const reviews = await options.aiReviewService.reviewCompanyFactConflicts(reviewItems, { ...options.executionContext, operation: "wiki_lint_ai_fact_review" });
  const entryById = new Map(reviewItems.map((item) => [item.entry.id, item.entry]));
  return (reviews || []).flatMap((review) => buildReviewFindingInput(review, entryById));
}

function buildReviewFindingInput(review = {}, entryById = new Map()) {
  const routedEntry = entryById.get(review.entryId);
  if (routedEntry && ["deferred", "blocked"].includes(review.auditState)) return [{
    category: "fact_audit_status", severity: review.auditState === "blocked" ? "warn" : "info",
    targetType: "entry", targetId: routedEntry.id, title: routedEntry.title,
    message: review.auditState === "blocked" ? "无法确认审计归属或来源完整性，本次事实审计未执行。" : "该公司的事实审计由独立后台任务处理，请查看对应审计记录。",
    detail: { auditState: review.auditState, reason: review.reason }, candidates: []
  }];
  const conflicts = Array.isArray(review.conflicts) ? review.conflicts.filter(Boolean) : [];
  const entry = entryById.get(review.entryId);
  if (!review.hasConflict || !conflicts.length || !entry) return [];
  return [{
    category: "cross_page_contradiction",
    severity: conflicts.some((conflict) => conflict.severity === "error") ? "error" : "warn",
    targetType: "entry",
    targetId: entry.id,
    title: entry.title,
    message: "AI 审校确认条目和来源存在事实冲突：" + Array.from(new Set(conflicts.map((item) => item.field).filter(Boolean))).join("、") + "。",
    detail: { contradictions: conflicts, reviewedBy: "ai" },
    candidates: [{ id: "research_resolve_contradiction", kind: "web_research", label: "补检索并解决冲突" }]
  }];
}

function buildReviewMessages(items = []) {
  return [
    {
      role: "system",
      content: [
        "你是企业知识库事实冲突审校器。你只判断条目内容和来源材料之间是否存在明确事实冲突。",
        "entryText 和 companyIntroData 都是待审条目内容，必须检查结构化基本信息、创始团队、融资及其他栏目，不得只审正文。",
        "必须输出 JSON 对象：{\"reviews\":[...]}。",
        "每个 review 包含 entryId、hasConflict、conflicts。conflicts 只允许包含 field、entryFact、sourceFact、sourceId、reason、severity。",
        "只在同一公司、同一字段出现明确不同事实时报告冲突，例如成立年份不同、CEO/创始人明确不是同一人、融资金额/轮次/投资方互相矛盾。",
        "不要把缺失信息、不同融资事件日期、新闻发布时间、投资方名单、职位后缀、人物引语、同一人姓名加称谓当成冲突。",
        "不要从语句片段猜人名；无法确认时 hasConflict=false。",
        "严禁输出正则抽取结果；必须基于语义判断。",
        ...(items.some(item => item.findings?.length) ? [semanticReviewInstructions()] : [])
      ].join("\n")
    },
    {
      role: "user",
      content: JSON.stringify({ entries: items }, null, 2)
    }
  ];
}

function normalizeReviewItem(item = {}) {
  return {
    entryId: String(item.entryId || item.entry?.id || "").trim(),
    title: String(item.title || item.entry?.title || "").trim(),
    entryText: normalizeText(item.entryText || buildEntryText(item.entry)),
    companyIntroData: item.entry?.companyIntroData ?? item.companyIntroData ?? null,
    ...(item.findings === undefined ? {} : { findings: normalizeSemanticReviewFindings(item.findings, String(item.entryId || item.entry?.id || "").trim()) }),
    sources: (item.sources || []).map((source) => ({
      sourceId: String(source.sourceId || source.id || "").trim(),
      title: String(source.title || "").trim(),
      text: normalizeText(source.text || buildSourceText(source))
    })).filter((source) => source.sourceId && source.text)
  };
}

function buildEntryText(entry = {}) {
  return [
    entry.summary || "",
    entry.companyIntro || "",
    ...Object.entries(entry.sections || {}).map(([name, value]) => `${name}: ${value}`)
  ].filter(Boolean).join("\n\n");
}

function buildSourceText(source = {}) {
  return [
    source.summary || "",
    source.parsedText || "",
    ...(source.publicPages || []).map((page) => [
      page.title || page.url || "",
      page.rawText || page.rawMarkdown || page.searchSummary || ""
    ].filter(Boolean).join("\n"))
  ].filter(Boolean).join("\n\n");
}

function validateReviewCoverage(reviews, batch) {
  if (!Array.isArray(reviews) || reviews.length !== batch.length) throw new Error("事实审计响应未覆盖全部请求条目");
  const seen = new Set();
  for (const review of reviews) {
    const item = batch.find(entry => entry.entryId === review?.entryId);
    if (!item || seen.has(review.entryId) || typeof review.hasConflict !== "boolean" || !Array.isArray(review.conflicts)) {
      throw new Error("事实审计响应身份或结果结构无效");
    }
    seen.add(review.entryId);
    validateSemanticReviewCoverage(review, item);
    if (review.hasConflict !== (review.conflicts.length > 0)) throw new Error("事实审计冲突标志与明细不一致");
    for (const conflict of review.conflicts) {
      if (!conflict || !normalizeConflict(conflict) || !item.sources.some(source => source.sourceId === conflict.sourceId)) {
        throw new Error("事实审计冲突缺少可核验字段或来源");
      }
    }
  }
}

function normalizeReviews(payload = {}) {
  const reviews = Array.isArray(payload.reviews) ? payload.reviews : [];
  return reviews.map((review) => ({
    entryId: String(review.entryId || "").trim(),
    hasConflict: review.hasConflict === true,
    ...(review.findingReviews === undefined ? {} : { findingReviews: normalizeSemanticReviews(review.findingReviews) }),
    conflicts: Array.isArray(review.conflicts) ? review.conflicts.map(normalizeConflict).filter(Boolean) : []
  })).filter((review) => review.entryId);
}

function normalizeConflict(conflict = {}) {
  const field = String(conflict.field || "").trim();
  const entryFact = String(conflict.entryFact || "").trim();
  const sourceFact = String(conflict.sourceFact || "").trim();
  if (!field || !entryFact || !sourceFact) return null;
  return {
    field,
    entryFact,
    sourceFact,
    sourceId: String(conflict.sourceId || "").trim(),
    reason: String(conflict.reason || "").trim(),
    severity: conflict.severity === "warn" ? "warn" : "error"
  };
}

function parseJsonObject(text) {
  try {
    const parsed = JSON.parse(String(text || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function normalizeText(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function normalizedBatchSize(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(20, Math.floor(parsed)) : 8;
}

function normalizeAiReviewLimit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return 80;
  return Math.min(1000, Math.floor(parsed));
}

function modelRequestUrl(config = {}) {
  const url = String(config.baseUrl || "").trim();
  if (!url) return "https://api.deepseek.com/chat/completions";
  return /\/chat\/completions(?:\?.*)?$/.test(url) ? url : `${url}/chat/completions`;
}

function defaultSignalWithTimeout(parentSignal, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  if (parentSignal) {
    if (parentSignal.aborted) controller.abort();
    else parentSignal.addEventListener("abort", () => controller.abort(), { once: true });
  }
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

module.exports = {
  createWikiLintAiReviewService,
  buildAiReviewFindingInputs,
  buildReviewFindingInput,
  buildReviewMessages,
  normalizeReviews,
  normalizeReviewItem,
  validateReviewCoverage
};
