"use strict";

const { recordTokenUsage } = require("../../shared/token-usage-service.js");
const {
  FINANCIAL_SECTION,
  buildFinancialExtractionInstruction
} = require("../formatting/company-financial-data-service.js");
const {
  FINANCING_SECTIONS,
  buildFinancingExtractionInstruction
} = require("../formatting/company-financing-data-service.js");
const { executeCompanyModelRequest } = require("../../ai/public.js");
const { resolveCompanyProfileRequestPolicy } = require("./company-profile-model-policy.js");
const {
  buildGeneratedTerminologyInstruction
} = require("../../text/public.js");
const {
  buildCompanyFieldQualityInstruction,
  buildFieldSpecificModelInput,
  buildGroupSpecificModelInput,
  normalizeFieldGroupResult
} = require("./company-profile-prompt-service.js");

function createCompanyProfileFieldAiService({
  appendAuditEvent,
  signalWithTimeout,
  modelRequestUrl,
  parseJsonObject,
  languageService,
  fetchImpl = (...args) => fetch(...args),
  readRuntimeEnv = () => "",
  recordUsage = recordTokenUsage
}) {
  async function callCompanyFieldModel(params) {
    const { field, title, material, context, config, apiKey, modelInput } = params;
    context.signal?.throwIfAborted?.();
    const fieldModelInput = buildFieldSpecificModelInput(field, material, modelInput);
    context.reportProgress?.({
      stage: "field-update",
      stageIndex: 2,
      entryTitle: title,
      fieldKind: field.kind,
      field: field.name,
      before: "",
      after: "",
      status: "pending",
      message: `正在生成「${field.name}」。`,
      detail: `模型：${config.model}`
    });
    const requestPolicy = resolveCompanyProfileRequestPolicy("field", readRuntimeEnv);
    const auditMeta = { file: material.title || "", field: field.name };
    const result = await executeCompanyModelRequest({
      config,
      apiKey,
      label: `字段「${field.name}」`,
      operation: "field",
      messages: buildFieldMessages({ ...params, fieldModelInput }),
      temperature: 0.1,
      responseFormat: { type: "json_object" },
      ...requestPolicy,
      context,
      signalWithTimeout,
      appendAuditEvent,
      fetchImpl,
      modelRequestUrl,
      recordUsage,
      readRuntimeEnv,
      auditMeta,
      usage: { type: "入库生成", meta: auditMeta },
      httpErrorLabel: `DeepSeek field ${field.name}`,
      parseResponse: (payload) => parseJsonObject(payload.choices?.[0]?.message?.content || "{}")
    }, `field:${field.kind}:${field.name}`);
    const parsed = result.value;
    const text = await languageService.translateGeneratedCompanyTextIfNeeded({ text: parsed.text || "", fieldName: field.name, title, material, context, config, apiKey });
    return {
      text,
      formatted: parsed.formatted,
      formattedSections: parsed.formattedSections,
      evidenceQuotes: parsed.evidenceQuotes || parsed.evidenceQuote || [],
      semanticValidation: parsed.semanticValidation || parsed.validation
    };
  }

  async function callCompanyFieldGroupModel(params) {
    const { group, title, material, context, config, apiKey, modelInput } = params;
    context.signal?.throwIfAborted?.();
    const groupModelInput = buildGroupSpecificModelInput(group, material, modelInput);
    context.reportProgress?.({
      stage: "field-update",
      stageIndex: 2,
      entryTitle: title,
      fieldKind: "group",
      field: group.name,
      before: "",
      after: "",
      status: "pending",
      message: `正在生成「${group.name}」。`,
      detail: `字段：${group.fields.map((field) => field.name).join("、")}`
    });
    const requestPolicy = resolveCompanyProfileRequestPolicy("field_group", readRuntimeEnv);
    const auditMeta = { file: material.title || "", group: group.name, fields: group.fields.map((field) => field.name).join(",") };
    const result = await executeCompanyModelRequest({
      config,
      apiKey,
      label: `字段组「${group.name}」`,
      operation: "field_group",
      messages: buildFieldGroupMessages({ ...params, groupModelInput }),
      temperature: 0.1,
      responseFormat: { type: "json_object" },
      ...requestPolicy,
      context,
      signalWithTimeout,
      appendAuditEvent,
      fetchImpl,
      modelRequestUrl,
      recordUsage,
      readRuntimeEnv,
      auditMeta,
      usage: {
        type: "入库生成",
        meta: {
          ...auditMeta,
          companyResearchGroup: group.key || group.name,
          companyResearchGroupLabel: group.name
        }
      },
      httpErrorLabel: `DeepSeek field group ${group.name}`,
      parseResponse: (payload) => normalizeFieldGroupResult(
        parseJsonObject(payload.choices?.[0]?.message?.content || "{}"),
        group
      )
    }, `group:${group.key || group.name}`);
    const normalized = result.value;
    for (const field of group.fields) {
      if (!normalized[field.name]) continue;
      normalized[field.name].text = await languageService.translateGeneratedCompanyTextIfNeeded({
        text: normalized[field.name].text || "",
        fieldName: field.name,
        title,
        material,
        context,
        config,
        apiKey
      });
    }
    return normalized;
  }

  return { callCompanyFieldGroupModel, callCompanyFieldModel };
}

function buildFieldMessages({ field, title, material, fieldModelInput, sourcePriorityText, buildSystemPrompt }) {
  return [
    { role: "system", content: [
      buildSystemPrompt(material), "", "你现在只生成一个 Wiki 字段，不要生成整份公司档案。",
      field.name === FINANCIAL_SECTION ? buildFinancialExtractionInstruction() : (FINANCING_SECTIONS.has(field.name) ? buildFinancingExtractionInstruction(field.name) : "输出 JSON 对象：{\"text\":\"字段正文\"}。"),
      "输出必须使用中文自然语言；公司名、人名、产品名、药品代号、股票代码、URL 可保留原文。",
      buildGeneratedTerminologyInstruction(),
      "只基于来源事实；没有证据时 text 返回空字符串。不要写“当前来源未找到”。",
      "非空字段同时输出 evidenceQuotes（1-3 条逐字正文摘录）和 semanticValidation={\"supported\":true|false,\"fieldAligned\":true|false,\"usesConflictedFacts\":true|false,\"reason\":\"\"}；摘录必须来自已清洗资料正文。",
      "只输出当前字段正文；不得输出其它 Wiki 栏目名、Markdown 标题或“## 投资领域/## 本轮融资/## 核心业务”等相邻栏目内容。",
      "“字段要求”“字段强证据片段”“通用 RAG 正文”“当前字段”等只是系统上下文标签，不是来源正文，禁止写入 text。",
      field.name === FINANCIAL_SECTION ? "财务字段正文要可直接审核；完整表格以 formatted 为准。" : (FINANCING_SECTIONS.has(field.name) ? "融资字段正文要可直接审核；完整轮次以 formatted.rounds 为准。" : "正文要可直接入库，去掉编号标题、网页噪声和重复句。适合表格的信息必须输出标准 Markdown 表格：半角 |、表头分隔行、不要使用全角竖线“｜”或单行伪表格。"),
      field.name === FINANCIAL_SECTION ? "财务与经营数据只写收入、利润、毛利、现金流、ARR、GMV、订单、客户数、成本、费用、亏损等经营财务指标；只有融资、投资方、估值、行业、产品或业务描述时 text 必须返回空字符串。" : "",
      buildCompanyFieldQualityInstruction([field]), "如果用户消息里包含“字段强证据片段”，该片段优先于通用正文，用于补全当前字段。"
    ].filter(Boolean).join("\n") },
    { role: "user", content: [
      `指定公司名称：${title}`,
      `文件名：${material.title}`,
      `来源优先级：${sourcePriorityText}`,
      `当前字段：${field.name}`,
      `字段要求：${field.instruction}`,
      material.fieldValidationFeedback
        ? `上次写入前校验未通过：${material.fieldValidationFeedback}。请仅使用当前字段强证据定点修复。`
        : "",
      "",
      "已清洗资料正文：",
      fieldModelInput
    ].filter(Boolean).join("\n") }
  ];
}

function buildFieldGroupMessages({ group, title, material, groupModelInput, sourcePriorityText, buildSystemPrompt }) {
  return [
    { role: "system", content: [
      buildSystemPrompt(material), "", "你现在生成一组 Wiki 字段，不要生成整份公司档案。",
      "输出 JSON 对象，顶层键必须是字段名；每个字段值为 {\"text\":\"字段正文\",\"formatted\":可选对象}。",
      "所有字段正文必须使用中文自然语言；公司名、人名、产品名、药品代号、股票代码、URL 可保留原文。",
      buildGeneratedTerminologyInstruction(),
      "只基于来源事实；没有证据时该字段 text 返回空字符串。不要写“当前来源未找到”。",
      "每个非空字段对象同时输出 evidenceQuotes（1-3 条逐字正文摘录）和 semanticValidation={\"supported\":true|false,\"fieldAligned\":true|false,\"usesConflictedFacts\":true|false,\"reason\":\"\"}；摘录必须来自已清洗资料正文。",
      "每个键只输出对应字段正文；不得在某个字段里输出其它 Wiki 栏目名、Markdown 标题或相邻栏目内容。",
      "“字段要求”“字段强证据片段”“通用 RAG 正文”“当前字段组”等只是系统上下文标签，不是来源正文，禁止写入任何字段 text。",
      "正文要可直接入库，去掉编号标题、网页噪声和重复句。", buildCompanyFieldQualityInstruction(group.fields),
      "适合表格的信息必须输出标准 Markdown 表格：半角 |、表头分隔行、不要使用全角竖线“｜”或单行伪表格。",
      group.fields.some((field) => field.name === FINANCIAL_SECTION) ? "财务与经营数据只写收入、利润、毛利、现金流、ARR、GMV、订单、客户数、成本、费用、亏损等经营财务指标；只有融资、投资方、估值、行业、产品或业务描述时该字段 text 必须返回空字符串。" : "",
      group.fields.some((field) => field.name === FINANCIAL_SECTION) ? buildFinancialExtractionInstruction() : "",
      group.fields.some((field) => FINANCING_SECTIONS.has(field.name)) ? Array.from(FINANCING_SECTIONS).filter((name) => group.fields.some((field) => field.name === name)).map((name) => buildFinancingExtractionInstruction(name, { grouped: true })).join("\n") : "",
      "如果用户消息里包含“字段强证据片段”，该片段优先于通用正文，用于补全对应字段。"
    ].filter(Boolean).join("\n") },
    { role: "user", content: [`指定公司名称：${title}`, `文件名：${material.title}`, `来源优先级：${sourcePriorityText}`, `当前字段组：${group.name}`, "字段要求：", group.fields.map((field) => `- ${field.name}：${field.instruction}`).join("\n"), "", "已清洗资料正文：", groupModelInput].join("\n") }
  ];
}

module.exports = {
  buildFieldGroupMessages,
  buildFieldMessages,
  createCompanyProfileFieldAiService
};
