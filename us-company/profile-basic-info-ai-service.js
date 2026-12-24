"use strict";

const { executeCompanyModelRequest } = require("../ai/public.js");
const { recordTokenUsage } = require("../shared/token-usage-service.js");
const { recordTextCitationMappings } = require("../text/public.js");
const {
  COMPANY_STAGE_EXTRACTION_RULE,
  normalizeAiBasicInfo
} = require("../shared-company/company-intro-basic-info.js");

function createProfileBasicInfoAiService({
  appendAuditEvent,
  signalWithTimeout,
  modelRequestUrl,
  parseJsonObject,
  fetchImpl = (...args) => fetch(...args),
  readRuntimeEnv = () => "",
  recordUsage = recordTokenUsage
}) {
  async function callCompanyBasicInfoModel({
    title,
    material,
    context,
    config,
    apiKey,
    modelInput,
    sourcePriorityText,
    buildSystemPrompt
  }) {
    context.signal?.throwIfAborted?.();
    context.reportProgress?.({
      stage: "field-update",
      stageIndex: 2,
      entryTitle: title,
      fieldKind: "companyIntroData",
      field: "公司基本信息",
      before: "",
      after: "",
      status: "pending",
      message: "正在生成「公司基本信息」。",
      detail: `模型：${config.model}`
    });
    const auditMeta = { file: material.title || "", field: "公司基本信息" };
    const result = await executeCompanyModelRequest({
      config,
      apiKey,
      label: "公司基本信息",
      operation: "basic_info",
      messages: buildBasicInfoMessages({
        title,
        material,
        modelInput,
        sourcePriorityText,
        buildSystemPrompt
      }),
      temperature: 0.1,
      responseFormat: { type: "json_object" },
      timeoutMs: Number(readRuntimeEnv("DEEPSEEK_FIELD_TIMEOUT_MS") || 20000),
      context,
      signalWithTimeout,
      appendAuditEvent,
      fetchImpl,
      modelRequestUrl,
      recordUsage,
      readRuntimeEnv,
      auditMeta,
      usage: { type: "入库生成", meta: auditMeta },
      httpErrorLabel: "DeepSeek basicInfo",
      parseResponse: (payload) => {
        const parsed = parseJsonObject(payload.choices?.[0]?.message?.content || "{}");
        recordBasicInfoCitationMappings(context, parsed.sourceCitations, material);
        return normalizeBasicInfo(parsed);
      }
    }, "us-profile:basic-info", { inputRevisionData: { companyName: title, materialTitle: material.title || "" } });
    return result.value;
  }

  return { callCompanyBasicInfoModel };
}

function buildBasicInfoMessages({
  title,
  material,
  modelInput,
  sourcePriorityText,
  buildSystemPrompt
}) {
  return [
    {
      role: "system",
      content: [
        buildSystemPrompt(material),
        "",
        "你现在只抽取公司基本信息，输出 JSON 对象：{\"basicInfo\":{...},\"sourceCitations\":{\"字段名\":[\"[S1]\"]}}。",
        "basicInfo 允许字段：公司名称、CEO、成立时间、总部地址、所属行业、公司阶段、官网 / 产品链接。",
        COMPANY_STAGE_EXTRACTION_RULE,
        "CEO 字段只能写一个人的姓名，例如“尤洋”；不能写句子、公司名、职位、履历、教育背景或“创始人兼CEO”。",
        "如果来源没有明确 CEO/首席执行官/负责人姓名，不要输出 CEO 字段。",
        "所属行业只能写明确行业名或赛道名，例如“本地生活”“企业服务”“医疗健康”；不能写“未披露”、新闻标题、融资事件、公司介绍句子或正文片段。没有明确行业证据时不要输出所属行业。",
        "只基于来源事实；没有证据的字段不要输出。basicInfo 保持纯字段值；每个非空字段必须在 sourceCitations 中列出对应的原始来源编号，只能使用正文已有的 [S#]。"
      ].join("\n")
    },
    {
      role: "user",
      content: [
        `指定公司名称：${title}`,
        `文件名：${material.title}`,
        `来源优先级：${sourcePriorityText}`,
        "",
        "已清洗资料正文：",
        modelInput
      ].join("\n")
    }
  ];
}

function normalizeBasicInfo(parsed = {}) {
  return normalizeAiBasicInfo(parsed);
}

function recordBasicInfoCitationMappings(context = {}, sourceCitations = {}, material = {}) {
  if (!sourceCitations || typeof sourceCitations !== "object" || Array.isArray(sourceCitations)) return;
  for (const [fieldName, citations] of Object.entries(sourceCitations)) {
    const text = Array.isArray(citations) ? citations.join(" ") : String(citations || "");
    recordTextCitationMappings(context, text, material, {
      stage: "basic_info_generation",
      fieldName
    });
  }
}

module.exports = {
  buildBasicInfoMessages,
  createProfileBasicInfoAiService,
  normalizeBasicInfo,
  recordBasicInfoCitationMappings
};
