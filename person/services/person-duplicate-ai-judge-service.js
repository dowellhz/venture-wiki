const { recordTokenUsage } = require("../../shared/token-usage-service.js");
const { executeModelRequest, createModelResultCheckpoint } = require("../../ai/model-execution-public.js");

const MODEL_CHECKPOINT_VERSION = "person-duplicate-judge-model-v1";

function createPersonDuplicateAiJudgeService({
  getModelConfig = () => ({}),
  appendAuditEvent = async () => {},
  fetchImpl = global.fetch,
  timeoutMs = 30000
} = {}) {
  async function judgeDuplicatePair({ left = {}, right = {} } = {}, context = {}) {
    const config = getModelConfig();
    const apiKey = config.apiKey || "";
    if ((!apiKey && config.requiresApiKey !== false) || typeof fetchImpl !== "function") {
      return fallbackDecision(left, right, "model unavailable");
    }
    const auditMeta = {
      leftId: left.id || "",
      rightId: right.id || "",
      leftTitle: left.title || "",
      rightTitle: right.title || ""
    };
    const messages = buildDuplicateJudgeMessages({ left, right });
    const checkpoint = context.modelCallBudget && context.modelBusinessTaskId
      ? createModelResultCheckpoint({
          taskId: context.modelBusinessTaskId,
          context,
          config,
          messages,
          namespace: "personDuplicateJudgeModel",
          stage: "response",
          artifactKey: "decision",
          designVersion: MODEL_CHECKPOINT_VERSION,
          inputRevisionData: { left: summarizePersonForAi(left), right: summarizePersonForAi(right) },
          requireConfirmation: true,
          validate: validateDuplicateDecision
        })
      : null;
    const restored = checkpoint?.restore();
    if (restored) return restored;
    const result = await executeModelRequest({
      config,
      apiKey,
      label: "人物重复判定",
      operation: "person_duplicate_judge",
      messages,
      temperature: 0,
      responseFormat: { type: "json_object" },
      timeoutMs,
      context,
      appendAuditEvent,
      fetchImpl,
      modelRequestUrl,
      recordUsage: recordTokenUsage,
      auditMeta,
      usage: { type: "人物清洗", meta: auditMeta },
      httpErrorLabel: "person duplicate judge",
      parseResponse: (payload) => normalizeDuplicateDecision(
        parseJsonObject(payload.choices?.[0]?.message?.content || "{}"),
        { left, right }
      ),
      beforeSuccessSettlement: checkpoint
        ? ({ value }) => checkpoint.save(value)
        : undefined
    });
    return result.value;
  }

  return { judgeDuplicatePair };
}

function validateDuplicateDecision(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)
    || typeof value.samePerson !== "boolean"
    || !Number.isFinite(value.confidence)
    || !["merge", "review", "keep_separate"].includes(value.recommendedAction)
    || typeof value.survivorId !== "string"
    || typeof value.reason !== "string"
    || !Array.isArray(value.supportingSignals)
    || !Array.isArray(value.conflictSignals)) {
    throw new Error("Invalid person duplicate model checkpoint");
  }
}

function buildDuplicateJudgeMessages({ left = {}, right = {} } = {}) {
  return [
    {
      role: "system",
      content: [
        "你是人物实体去重判定器。任务是判断两个人物条目是否指向同一个真实人物。",
        "只能依据输入中的姓名、公司、职位、人物简介、事实、证据摘录和来源上下文判断；不要联网，不要补充输入之外的信息。",
        "输出必须是 JSON 对象，格式：",
        "{\"samePerson\":true,\"confidence\":0.0,\"recommendedAction\":\"merge|review|keep_separate\",\"survivorId\":\"\",\"reason\":\"简短中文原因\",\"supportingSignals\":[\"信号\"],\"conflictSignals\":[\"冲突\"]}",
        "",
        "判定规则：",
        "- 不能只因姓名相同就判定同一人。",
        "- 如果公司、职位、行业和履历能组成合理连续职业轨迹，且没有冲突证据，可以判定 samePerson=true。",
        "- 如果同名但公司/行业/履历明显无关，或同时期身份冲突且无法解释，应判定 samePerson=false。",
        "- confidence >= 0.85 且 samePerson=true 时 recommendedAction 才能是 merge。",
        "- 0.6 到 0.85 或证据不足时 recommendedAction=review。",
        "- 明显不是同一人时 recommendedAction=keep_separate。",
        "- survivorId 应选择信息更完整、updatedAt 更新或公司关系更多的条目；不确定可为空。"
      ].join("\n")
    },
    {
      role: "user",
      content: JSON.stringify({
        left: summarizePersonForAi(left),
        right: summarizePersonForAi(right)
      }, null, 2)
    }
  ];
}

function summarizePersonForAi(entry = {}) {
  return {
    id: entry.id || "",
    title: entry.title || "",
    status: entry.status || "",
    owner: entry.owner || "",
    updatedAt: entry.updatedAt || "",
    summary: sliceText(entry.summary, 400),
    companies: Array.isArray(entry.personProfile?.currentCompanies) ? entry.personProfile.currentCompanies : [],
    currentTitle: entry.personProfile?.currentTitle || "",
    companyRelations: (entry.personProfile?.companyRelations || []).slice(0, 8).map((relation) => ({
      companyId: relation.companyEntryId || relation.companyId || "",
      companyName: relation.companyName || "",
      companyNames: relation.companyNames || relation.companyNameOptions || [],
      role: relation.role || "",
      relationType: relation.relationType || ""
    })),
    profileText: sliceText(entry.personProfile?.profileText || entry.sections?.人物简介 || "", 800),
    sections: Object.fromEntries(Object.entries(entry.sections || {})
      .filter(([key]) => ["人物简介", "当前身份", "工作经历", "教育经历", "关联公司", "观点与成果", "发表观点"].includes(key))
      .map(([key, value]) => [key, sliceText(value, 700)])),
    facts: (entry.personFacts || []).slice(0, 12).map((fact) => ({
      factType: fact.factType || "",
      value: truncateObjectStrings(fact.normalizedValue || fact.value || {}, 240),
      confidence: fact.confidence
    })),
    evidence: (entry.evidence || []).slice(0, 8).map((item) => ({
      sourceType: item?.sourceType || "",
      sourceName: item?.sourceName || "",
      title: item?.title || "",
      url: item?.url || "",
      excerpt: sliceText(item?.excerpt || "", 700)
    }))
  };
}

function normalizeDuplicateDecision(raw = {}, { left = {}, right = {} } = {}) {
  const confidence = clamp01(Number(raw.confidence));
  const samePerson = raw.samePerson === true || String(raw.samePerson || "").toLowerCase() === "true";
  const action = normalizeRecommendedAction(raw.recommendedAction, { samePerson, confidence });
  const survivorId = [left.id, right.id].includes(raw.survivorId) ? raw.survivorId : chooseDefaultSurvivor(left, right);
  return {
    samePerson,
    confidence,
    recommendedAction: action,
    survivorId: samePerson ? survivorId : "",
    reason: String(raw.reason || "").trim().slice(0, 500),
    supportingSignals: normalizeStringArray(raw.supportingSignals, 8),
    conflictSignals: normalizeStringArray(raw.conflictSignals, 8)
  };
}

function normalizeRecommendedAction(value = "", { samePerson = false, confidence = 0 } = {}) {
  const action = String(value || "").trim();
  if (["merge", "review", "keep_separate"].includes(action)) {
    if (action === "merge" && (!samePerson || confidence < 0.85)) return samePerson ? "review" : "keep_separate";
    return action;
  }
  if (!samePerson) return "keep_separate";
  return confidence >= 0.85 ? "merge" : "review";
}

function fallbackDecision(left = {}, right = {}, reason = "") {
  return {
    samePerson: false,
    confidence: 0,
    recommendedAction: "review",
    survivorId: "",
    reason: reason || `AI unavailable for ${left.title || left.id || "left"} / ${right.title || right.id || "right"}`,
    supportingSignals: [],
    conflictSignals: []
  };
}

function chooseDefaultSurvivor(left = {}, right = {}) {
  const leftScore = scoreSurvivor(left);
  const rightScore = scoreSurvivor(right);
  if (rightScore > leftScore) return right.id || "";
  return left.id || "";
}

function scoreSurvivor(entry = {}) {
  return [
    entry.updatedAt ? Date.parse(entry.updatedAt) / 1000000000000 : 0,
    (entry.personFacts || []).length,
    (entry.evidence || []).length,
    (entry.personProfile?.companyRelations || []).length,
    String(entry.personProfile?.profileText || entry.sections?.人物简介 || "").length / 1000
  ].reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
}

function normalizeStringArray(value, limit = 8) {
  return (Array.isArray(value) ? value : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean)
    .slice(0, limit);
}

function truncateObjectStrings(value, max = 240) {
  if (typeof value === "string") return sliceText(value, max);
  if (Array.isArray(value)) return value.map((item) => truncateObjectStrings(item, max));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, truncateObjectStrings(item, max)]));
  }
  return value;
}

function parseJsonObject(content = "") {
  const trimmed = String(content || "").trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/i, "").trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) throw new Error("person duplicate judge response is not JSON");
  return JSON.parse(trimmed.slice(start, end + 1));
}

function modelRequestUrl(config = {}) {
  const url = String(config.baseUrl || "").replace(/\/+$/, "");
  return /\/chat\/completions(?:\?.*)?$/.test(url) ? url : `${url}/chat/completions`;
}

function sliceText(value = "", max = 300) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function clamp01(value) {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

module.exports = {
  createPersonDuplicateAiJudgeService,
  buildDuplicateJudgeMessages,
  normalizeDuplicateDecision,
  validateDuplicateDecision,
  summarizePersonForAi,
  parseJsonObject
};
