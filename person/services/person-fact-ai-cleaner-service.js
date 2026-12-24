const { create: createPersonFactModel } = require("../model/person-fact-model.js");
const { buildPersonFactRowDefinitionPrompt } = require("../model/person-fact-schema.js");
const { resolvePersonCompanyEntity } = require("./person-company-entity-resolver.js");
const { recordTokenUsage } = require("../../shared/token-usage-service.js");
const { executeModelRequest, createModelResultCheckpoint } = require("../../ai/model-execution-public.js");

function createPersonFactAiCleanerService({
  readRuntimeEnv = () => "",
  getModelConfig = () => ({}),
  appendAuditEvent = async () => {},
  factModel = null,
  now = () => new Date().toISOString(),
  id = stableId,
  fetchImpl = global.fetch
} = {}) {
  const model = factModel || createPersonFactModel({ now, id });

  async function cleanFacts({ personName = "", companyName = "", personId = "", facts = [], evidence = [], signal = null, context = {} } = {}) {
    const config = getModelConfig();
    const apiKey = config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || "";
    if ((!apiKey && config.requiresApiKey !== false) || typeof fetchImpl !== "function") return facts;
    const inputFacts = (facts || []).map(summarizeFactForAi).filter((fact) => fact.factType);
    if (!inputFacts.length && !(evidence || []).length) return [];
    const evidenceIds = new Set((evidence || []).map((item) => String(item?.id || "")).filter(Boolean));
    const evidenceById = new Map((evidence || []).map((item) => [String(item?.id || ""), item]).filter(([key]) => key));
    const messages = buildCleanerMessages({ personName, companyName, facts: inputFacts, evidence });
    const executionContext = { ...context, signal: context.signal || signal };
    const checkpoint = createModelResultCheckpoint({ context: executionContext, config, messages,
      namespace: "personFactCleanModel", stage: "cleaned", artifactKey: "result",
      designVersion: "person-fact-clean-model-v1", validate: assertCleanerResult,
      inputRevisionData: { personId, personName, companyName } });
    const restored = checkpoint?.restore();
    const parsed = restored || await requestCleanedFacts();
    return normalizeCleanedFacts(parsed);

    async function requestCleanedFacts() {
      const auditMeta = { personName, companyName };
      const result = await executeModelRequest({
        config,
        apiKey,
        label: "人物事实清洗",
        operation: "person_fact_clean",
        messages,
        temperature: 0,
        responseFormat: { type: "json_object" },
        timeoutMs: Number(readRuntimeEnv("DEEPSEEK_PERSON_CLEAN_TIMEOUT_MS") || 30000),
        context: executionContext,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        recordUsage: recordTokenUsage,
        auditMeta,
        usage: { type: "人物清洗", meta: auditMeta },
        httpErrorLabel: "person fact cleaner",
        beforeSuccessSettlement: checkpoint
          ? ({ value }) => checkpoint.save(value).catch(error => {
            throw Object.assign(error, { code: "PERSON_FACT_CLEAN_CHECKPOINT_UNCONFIRMED" });
          })
          : undefined,
        parseResponse: (payload) => parseJsonObject(payload.choices?.[0]?.message?.content || "{}")
      });
      return result.value;
    }

    function normalizeCleanedFacts(parsed) {
      const cleaned = Array.isArray(parsed.facts) ? parsed.facts : [];
      return model.mergeFacts([], cleaned
        .map((fact) => normalizeAiFact(fact, { evidenceIds, evidenceById, companyName }))
        .filter(Boolean)
        .map((fact) => model.buildFact({
          personId: fact.personId || inputFacts[0]?.personId || personId || "",
          factType: fact.factType,
          status: fact.status,
          confidence: fact.confidence,
          value: fact.value,
          evidenceIds: fact.evidenceIds
        })));
    }
  }

  return { cleanFacts };
}

function assertCleanerResult(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.facts)) {
    throw new Error("人物事实清洗 checkpoint 结果无效");
  }
}

function buildCleanerMessages({ personName = "", companyName = "", facts = [], evidence = [] } = {}) {
  return [
    {
      role: "system",
      content: [
        "你是人物资料结构化清洗器。你只做事实归并、字段修正和脏数据剔除，只能输出候选事实或证据摘要中明确出现的事实。",
        "输出必须是 JSON 对象：{\"facts\":[...]}。",
        "每个 fact 只能包含 factType、value、evidenceIds、confidence。",
        "允许 factType：current_role、work_experience、education、news、opinion、external_link、profile。",
        "",
        "行字段定义如下，必须严格遵守：",
        buildPersonFactRowDefinitionPrompt(),
        "",
        "硬性规则：",
        "- education.value.school 只能是学校或教育机构名，不能包含“他/她拥有/毕业于/获得/保送至/攻读/博士是/年从/从”等叙述。",
        "- education.value.degree 只能是学历或学位层级，如 本科、学士、硕士、博士、MBA。",
        "- education.value.field 只能是专业或方向，不要把学校名、教授/导师等职称或整句放进去。",
        "- “某人是 A 大学副教授/硕士生导师/教授/研究员”属于任职或职称证据，不是 education；没有明确毕业院校时不要据此生成 education。",
        "- 如果证据摘要明确写出多个教育阶段或多所学校，应拆成多条 education fact；例如“先后在 A、B 和 C 完成本科、硕士及博士”可输出 A/本科、B/硕士、C/博士，但不要把整句塞进 school 或 field。",
        "- current_role 表示当前身份；同一组织和职位已在 current_role 中出现时，不要再输出重复的当前 work_experience。",
        "- current_role.value 必须区分 rawOrganization、canonicalOrganization、organizationType、matchesContextCompany；organizationType 只能是 company、alias、product、headline、technology、event、unknown。",
        "- rawOrganization 放原文出现的组织相关短语；canonicalOrganization 只放你确认的公司实体名；organization 只在确认是公司实体时填写。",
        "- 如果原文是产品名、技术路线、新闻标题或英文缩写别名，不要把它当 organization；应设置 organizationType 为 product/headline/technology/alias，并说明 matchesContextCompany。",
        "- work_experience.value.organization 只能是机构名，不能是新闻句子或长描述；历史任职公司允许不同于关联公司。",
        "- opinion 用于“观点与成果”栏目；必须由 AI 归纳，不要复制网页原文长段落。",
        "- opinion 每个人输出 2-5 条，优先覆盖：战略判断、技术路线、产业观点、代表成果；只有全部证据确实只有一个观点时才输出 1 条。",
        "- 每条 opinion.value.summary 或 value.claim 控制在 60-90 个中文字符，必须是一条完整判断或成果描述；超过 90 个中文字符会被系统丢弃。",
        "- 可以保留关键信息和必要语境，但不要保留采访提问、整段原文、寒暄或背景铺垫。",
        "- 删除网页免责声明、版权声明、平台声明，例如“该文观点仅代表作者本人”“搜狐号系信息发布平台”“搜狐仅提供信息存储空间服务”。",
        "- 同一观点重复时合并，不要输出意思相近的多条。",
        "- opinion.value.url 或 sourceUrl 放原文链接；正文里不要拼接 URL。",
        "- 每条 opinion 必须引用 supporting evidenceIds；如果证据有 URL，value.url 或 value.sourceUrl 必须填写对应原文链接。",
        "- news 只保留事件标题或一句话摘要；长采访、长新闻段落应归纳后放入短 opinion.summary，或删除。",
        "- 字段无法确定时删除该 fact，不要猜。",
        "- evidenceIds 只能从输入 fact 的 evidenceIds 中选择。"
      ].join("\n")
    },
    {
      role: "user",
      content: [
        `人物：${personName}`,
        `关联公司：${companyName}`,
        "",
        "候选事实 JSON：",
        JSON.stringify(facts, null, 2),
        "",
        "证据摘要 JSON：",
        JSON.stringify((evidence || []).map(summarizeEvidenceForAi), null, 2)
      ].join("\n")
    }
  ];
}

function summarizeFactForAi(fact = {}) {
  const value = fact.normalizedValue || fact.value || {};
  return {
    id: fact.id || "",
    personId: fact.personId || "",
    factType: fact.factType || "",
    confidence: Number.isFinite(Number(fact.confidence)) ? Number(fact.confidence) : 0.5,
    value: sanitizeFactValueForAi(value),
    evidenceIds: Array.isArray(fact.evidenceIds) ? fact.evidenceIds.filter(Boolean) : []
  };
}

function summarizeEvidenceForAi(evidence = {}) {
  return {
    id: evidence.id || "",
    sourceType: evidence.sourceType || "",
    sourceName: evidence.sourceName || "",
    title: evidence.title || "",
    url: evidence.url || "",
    excerpt: stripPersonBoilerplate(String(evidence.excerpt || "")).slice(0, 500)
  };
}

function normalizeAiFact(fact = {}, { evidenceIds = new Set(), evidenceById = new Map(), companyName = "" } = {}) {
  const factType = String(fact.factType || "").trim();
  if (!["current_role", "work_experience", "education", "news", "opinion", "external_link", "profile"].includes(factType)) return null;
  const value = fact.value && typeof fact.value === "object" && !Array.isArray(fact.value) ? { ...fact.value } : {};
  if (!Object.keys(value).length) return null;
  const ids = (Array.isArray(fact.evidenceIds) ? fact.evidenceIds : [])
    .map((item) => String(item || "").trim())
    .filter((item) => item && evidenceIds.has(item));
  if (!ids.length && evidenceIds.size) return null;
  if (factType === "opinion") {
    attachOpinionSourceUrl(value, ids, evidenceById);
    if (!isValidOpinionValue(value)) return null;
  }
  if (factType === "current_role" || factType === "work_experience") {
    const resolved = resolvePersonCompanyEntity({
      factType,
      value,
      contextCompanyNames: companyName ? [companyName] : []
    });
    if (!resolved.accepted && factType === "work_experience") return null;
    value.rawOrganization = resolved.value.rawOrganization || value.rawOrganization || value.organization || "";
    value.canonicalOrganization = resolved.value.canonicalOrganization || value.canonicalOrganization || value.organization || "";
    value.organizationType = resolved.value.organizationType || value.organizationType || "unknown";
    value.matchesContextCompany = Boolean(resolved.value.matchesContextCompany);
    value.entityResolutionStatus = resolved.value.entityResolutionStatus;
    value.entityRejectReason = resolved.value.entityRejectReason || "";
    value.resolvedCompanyName = resolved.value.resolvedCompanyName || "";
    value.resolvedCompanyMatch = resolved.value.resolvedCompanyMatch || "";
    value.organization = resolved.accepted ? (resolved.value.organization || "") : "";
    if (factType === "current_role" && !resolved.accepted) {
      return {
        personId: String(fact.personId || "").trim(),
        factType,
        status: "rejected",
        confidence: Number.isFinite(Number(fact.confidence)) ? Number(fact.confidence) : 0.75,
        value,
        evidenceIds: ids
      };
    }
  }
  if (factType === "education" && !isValidEducationValue(value)) return null;
  return {
    personId: String(fact.personId || "").trim(),
    factType,
    status: "accepted",
    confidence: Number.isFinite(Number(fact.confidence)) ? Number(fact.confidence) : 0.75,
    value,
    evidenceIds: ids
  };
}

function isValidEducationValue(value = {}) {
  const school = String(value.school || value.organization || "").trim();
  const field = String(value.field || "").trim();
  if (!school || school.length > 80) return false;
  if (!/(大学|学院|学校|University|Institute|School|College|商学院)/i.test(school)) return false;
  if (/(他拥有|她拥有|其拥有|毕业于|就读于|获得|保送|攻读|完成|先后|年先后|在读|博士是|硕士是|先生是|女士是|现任|曾任|担任|年从|从)/.test(school)) return false;
  if (/(教授|导师|讲师|研究员|院士|博士后|博士生导师|硕士生导师)/.test(school)) return false;
  if (/[、，。；：]/.test(school) || /^(在|于|年|后)/.test(school)) return false;
  if (field && /(大学|学院|学校|University|Institute|School|College|毕业|就读|获得|保送|攻读|完成|先后|拥有|教授|导师|讲师|研究员|院士|博士后|博士生导师|硕士生导师)/i.test(field)) return false;
  return true;
}

function attachOpinionSourceUrl(value = {}, ids = [], evidenceById = new Map()) {
  if (value.url || value.sourceUrl) return value;
  const evidence = ids.map((item) => evidenceById.get(item)).find((item) => item?.url);
  if (!evidence?.url) return value;
  value.sourceUrl = evidence.url;
  value.sourceName = value.sourceName || evidence.sourceName || "";
  return value;
}

function isValidOpinionValue(value = {}) {
  const summary = stripPersonBoilerplate(String(value.summary || value.claim || "")).replace(/\s+/g, "").trim();
  if (!summary) return false;
  if (summary.length < 45) return false;
  if (summary.length > 90) return false;
  if (/《[^》]{8,}》/.test(summary)) return false;
  if (/我们还看到|你怎么看|怎么看|请问|表示[:：]|认为[:：]/.test(summary)) return false;
  if (isPersonBoilerplateText(summary)) return false;
  return true;
}

function sanitizeFactValueForAi(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key,
    typeof item === "string" ? stripPersonBoilerplate(item) : item
  ]));
}

function stripPersonBoilerplate(text = "") {
  return String(text || "")
    .replace(/平台声明[:：]?[^。！？!?；;\n]{0,220}?搜狐仅提供信息存储空间服务/g, " ")
    .replace(/该文观点仅代表作者本人[，,；;、\s]*搜狐号系信息发布平台[，,；;、\s]*搜狐仅提供信息存储空间服务/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function isPersonBoilerplateText(text = "") {
  return /平台声明|该文观点仅代表作者本人|搜狐号系信息发布平台|搜狐仅提供信息存储空间服务/.test(String(text || ""));
}

function parseJsonObject(content = "") {
  const trimmed = String(content || "").trim().replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/```$/i, "").trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) throw new Error("person fact cleaner response is not JSON");
  return JSON.parse(trimmed.slice(start, end + 1));
}

function modelRequestUrl(config = {}) {
  const url = String(config.baseUrl || "").replace(/\/+$/, "");
  return /\/chat\/completions(?:\?.*)?$/.test(url) ? url : `${url}/chat/completions`;
}

function stableId(prefix, parts = []) {
  const text = parts.map((item) => String(item || "")).join("|");
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  return `${prefix}_${Math.abs(hash).toString(36)}`;
}

module.exports = {
  createPersonFactAiCleanerService,
  buildCleanerMessages,
  parseJsonObject
};
