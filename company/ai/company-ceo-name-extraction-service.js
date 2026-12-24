"use strict";

const { Result, resultFailureMetadata, resultToError } = require("../../shared/result.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const { recordTokenUsage } = require("../../shared/token-usage-service.js");
const {
  createModelResultCheckpoint,
  executeModelRequest,
  observeModelCall,
  recordModelCallWarnings,
  recordModelResultWarnings
} = require("../../ai/public.js");

function createCompanyCeoNameExtractionService({
  getModelConfig,
  appendAuditEvent,
  signalWithTimeout,
  isAbortError,
  modelRequestUrl,
  parseJsonObject,
  fetchImpl = (...args) => fetch(...args),
  readRuntimeEnv = () => "",
  recordUsage = recordTokenUsage
}) {
  const audit = createAuditRecorder(appendAuditEvent);

  async function extractCompanyCeoNames(company = {}, context = {}) {
    const warningOffset = context.modelCallWarnings?.length || 0;
    const config = getModelConfig();
    const apiKey = config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || "";
    const sourceText = buildCompanyCeoExtractionText(company);
    if (!sourceText.trim()) return [];
    try {
      context.signal?.throwIfAborted?.();
      const messages = buildCompanyCeoExtractionMessages(company, sourceText);
      const checkpoint = createModelResultCheckpoint({ context, config, messages,
        namespace: "companyCeoNames", stage: "extracted", artifactKey: "names",
        designVersion: "ceo-name-normalization-v1", validate: assertCheckpointResult });
      const restored = checkpoint?.restore();
      if (restored !== null && restored !== undefined) {
        if (Array.isArray(restored)) return restored;
        recordModelCallWarnings(context, restored.warnings);
        return restored.names;
      }
      if (!apiKey && config.requiresApiKey !== false) throw resultToError(Result.fail("CEO 姓名模型未配置", { code: "CEO_EXTRACTION_UNAVAILABLE" }));
      await observeModelCall(context, "CEO_EXTRACTION_PROGRESS_UNCONFIRMED", () => context.reportProgress?.({
        stage: "person-ceo-name-extraction",
        stageIndex: 4,
        message: `正在用 AI 识别「${company.title || "公司"}」CEO 姓名。`,
        detail: "仅抽取人名，不抽履历。"
      }));
      context.signal?.throwIfAborted?.();
      const auditMeta = { companyId: company.id || "", companyName: company.title || "" };
      const result = await executeModelRequest({
        config,
        apiKey,
        label: "人物 CEO 姓名识别",
        operation: "person_ceo_name_extraction",
        messages,
        temperature: 0,
        responseFormat: { type: "json_object" },
        timeoutMs: Number(readRuntimeEnv("DEEPSEEK_PERSON_CEO_NAME_TIMEOUT_MS") || 15000),
        context,
        signalWithTimeout,
        appendAuditEvent,
        fetchImpl,
        modelRequestUrl,
        recordUsage,
        readRuntimeEnv,
        auditMeta,
        usage: { type: "人物入库", meta: auditMeta },
        httpErrorLabel: "DeepSeek CEO name",
        preserveResultOnConfirmationFailure: true,
        beforeSuccessSettlement: checkpoint
          ? async ({ value }) => {
            try {
              await checkpoint.save({
                kind: "ceo-name-extraction-v2", names: value,
                warnings: (context.modelCallWarnings || []).slice(warningOffset)
              });
            } catch (error) {
              throw Object.assign(error, { code: "CEO_EXTRACTION_CHECKPOINT_UNCONFIRMED" });
            }
          }
          : undefined,
        parseResponse: (payload) => {
          const parsed = parseJsonObject(payload.choices?.[0]?.message?.content || "{}");
          if (!Array.isArray(parsed?.people) && !Array.isArray(parsed?.names)) {
            throw new Error("CEO 姓名模型结果缺少 people/names 数组");
          }
          return normalizeCeoExtractionResult(parsed);
        }
      });
      context.signal?.throwIfAborted?.();
      recordModelResultWarnings(context, result);
      if (checkpoint && (context.modelCallWarnings || []).slice(warningOffset)
        .some(warning => warning.code !== "CEO_EXTRACTION_CHECKPOINT_UNCONFIRMED")) await observeModelCall(context, "CEO_EXTRACTION_CHECKPOINT_UNCONFIRMED", () => checkpoint.save({
        kind: "ceo-name-extraction-v2", names: result.value,
        warnings: (context.modelCallWarnings || []).slice(warningOffset)
      }));
      context.signal?.throwIfAborted?.();
      return result.value;
    } catch (error) {
      if (context.signal?.aborted || isAbortError?.(error)) throw error;
      await observeModelCall(context, "CEO_EXTRACTION_FAILURE_AUDIT_UNCONFIRMED", () => audit.record("person.ceo_name_extraction.failed", {
        actor: "人物入库",
        companyId: company.id || "",
        companyName: company.title || "",
        reason: error.message || String(error)
      }));
      const failure = Result.fail(error, { code: "CEO_EXTRACTION_FAILED", ...resultFailureMetadata(error) });
      recordModelCallWarnings(context, [failure]);
      throw resultToError(failure);
    }
  }

  return { extractCompanyCeoNames };
}

function assertCheckpointResult(result) {
  const names = Array.isArray(result) ? result : result?.names;
  if (!Array.isArray(result) && (result?.kind !== "ceo-name-extraction-v2" || !Array.isArray(result.warnings))) {
    throw new Error("CEO 姓名 checkpoint 格式无效");
  }
  if (!Array.isArray(names) || names.some(name => typeof name !== "string" || !name.trim())) {
    throw new Error("CEO 姓名 checkpoint 结果无效");
  }
}

function buildCompanyCeoExtractionText(company = {}) {
  const basicInfo = company.companyIntroData?.basicInfo || {};
  const foundingTeam = company.companyIntroData?.foundingTeam || {};
  const parts = [
    `公司名称：${company.title || basicInfo.公司名称 || ""}`,
    `结构化 CEO 字段：${basicInfo.CEO || ""}`,
    `公司基本信息：${objectToCompactText(basicInfo)}`,
    `CEO 栏目：${company.sections?.CEO || ""}`,
    `创始团队：${foundingTeam.content || company.sections?.创始团队 || ""}`,
    `公司简介：${company.summary || ""}`,
    `正文片段：${company.companyIntro || ""}`
  ];
  return parts
    .map((item) => String(item || "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, 12000);
}

function buildCompanyCeoExtractionMessages(company = {}, sourceText = "") {
  return [
    {
      role: "system",
      content: [
        "你只负责从公司资料中抽取当前 CEO/首席执行官/创始人兼 CEO 的真实人物姓名。",
        "只抽取‘指定公司’本身的 CEO；子公司、子品牌、业务线、地区或产品的 CEO 不属于指定公司的 CEO，必须排除。",
        "如果职位前明确出现另一个组织名称，例如‘子品牌名 + 首席执行官 + 人名’，该人物属于其他任职主体，必须排除。",
        "输出 JSON 对象，格式必须是：{\"people\":[{\"name\":\"姓名\",\"role\":\"职位\",\"evidence\":\"原文短句\"}]}。",
        "name 只能是人名，不能包含公司名、职位、履历、学校、年份、标点说明或“CEO/创始人”等头衔。",
        "如果资料只给出一整段履历，要理解句子后只抽取人名。",
        "如果没有明确人名，输出 {\"people\":[]}。",
        "不要根据常识补全；只能基于输入资料。"
      ].join("\n")
    },
    {
      role: "user",
      content: [
        `指定公司：${company.title || company.companyIntroData?.basicInfo?.公司名称 || ""}`,
        "",
        "公司资料：",
        sourceText
      ].join("\n")
    }
  ];
}

function normalizeCeoExtractionResult(parsed = {}) {
  const items = Array.isArray(parsed.people)
    ? parsed.people
    : (Array.isArray(parsed.names) ? parsed.names.map((name) => ({ name })) : []);
  const seen = new Set();
  const names = [];
  for (const item of items) {
    const name = String(typeof item === "string" ? item : item?.name || "").trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

function objectToCompactText(value = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  return Object.entries(value)
    .map(([key, item]) => `${key}：${String(item || "").replace(/\s+/g, " ").trim()}`)
    .filter((item) => !/：$/.test(item))
    .join("；");
}

module.exports = {
  createCompanyCeoNameExtractionService,
  buildCompanyCeoExtractionText,
  buildCompanyCeoExtractionMessages,
  normalizeCeoExtractionResult
};
