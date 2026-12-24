const {
  FINANCIAL_SECTION,
  buildFinancialExtractionInstruction
} = require("../shared-company/company-financial-data-service.js");
const {
  FINANCING_SECTIONS,
  buildFinancingExtractionInstruction
} = require("../shared-company/company-financing-data-service.js");
const { executeCompanyModelRequest } = require("../ai/public.js");
const {
  buildGeneratedTerminologyInstruction
} = require("../text/public.js");
const {
  buildFieldSpecificModelInput,
  buildGroupSpecificModelInput,
  normalizeFieldGroupResult
} = require("./profile-prompt-service.js");
const { recordTokenUsage } = require("../shared/token-usage-service.js");
const { recordTextCitationMappings } = require("../text/public.js");

function createProfileFieldAiService({
  appendAuditEvent,
  signalWithTimeout,
  modelRequestUrl,
  parseJsonObject,
  languageService,
  fetchImpl = (...args) => fetch(...args),
  readRuntimeEnv = () => "",
  recordUsage = recordTokenUsage
}) {
  async function callCompanyFieldModel({
    field,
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
    const auditMeta = { file: material.title || "", field: field.name };
    const result = await executeCompanyModelRequest({
      config,
      apiKey,
      label: `字段「${field.name}」`,
      operation: "field",
      messages: buildFieldMessages({
        field,
        title,
        material,
        fieldModelInput,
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
      httpErrorLabel: `DeepSeek field ${field.name}`,
      parseResponse: (payload) => parseJsonObject(payload.choices?.[0]?.message?.content || "{}")
    }, `us-profile:field:${field.name}`, { inputRevisionData: {
      companyName: title, materialTitle: material.title || "", field: field.name
    } });
    const parsed = result.value;
    recordTextCitationMappings(context, parsed.text || "", material, {
      stage: "field_generation",
      fieldName: field.name
    });
    const text = await languageService.translateGeneratedCompanyTextIfNeeded({
      text: parsed.text || "",
      fieldName: field.name,
      title,
      material,
      context,
      config,
      apiKey
    });
    return { text, formatted: parsed.formatted, formattedSections: parsed.formattedSections };
  }

  async function callCompanyFieldGroupModel({
    group,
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
    const auditMeta = { file: material.title || "", group: group.name, fields: group.fields.map((field) => field.name).join(",") };
    const result = await executeCompanyModelRequest({
      config,
      apiKey,
      label: `字段组「${group.name}」`,
      operation: "field_group",
      messages: buildFieldGroupMessages({
        group,
        title,
        material,
        groupModelInput,
        sourcePriorityText,
        buildSystemPrompt
      }),
      temperature: 0.1,
      responseFormat: { type: "json_object" },
      timeoutMs: Number(readRuntimeEnv("DEEPSEEK_FIELD_GROUP_TIMEOUT_MS") || 30000),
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
    }, `us-profile:field-group:${group.key || group.name}`, { inputRevisionData: {
      companyName: title, materialTitle: material.title || "", group: group.key || group.name,
      fields: group.fields.map(field => field.name)
    } });
    const normalized = result.value;
    for (const field of group.fields) {
      if (!normalized[field.name]) continue;
      recordTextCitationMappings(context, normalized[field.name].text || "", material, {
        stage: "field_generation",
        fieldName: field.name
      });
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
    {
      role: "system",
      content: [
        buildSystemPrompt(material),
        "",
        "你现在只生成一个 Wiki 字段，不要生成整份公司档案。",
        field.name === FINANCIAL_SECTION
          ? buildFinancialExtractionInstruction()
          : (FINANCING_SECTIONS.has(field.name) ? buildFinancingExtractionInstruction(field.name) : "输出 JSON 对象：{\"text\":\"字段正文\"}。"),
        "输出必须使用中文自然语言；公司名、人名、产品名、药品代号、股票代码、URL 可保留原文。",
        buildGeneratedTerminologyInstruction(),
        "只基于来源事实；没有证据时 text 返回空字符串。不要写“当前来源未找到”。",
        "非空 text 中每项事实都必须保留已清洗资料正文里对应的 [S#] 原始来源编号；只能使用已有编号，不得编造或删除。",
        field.name === FINANCIAL_SECTION
          ? "财务字段正文要可直接审核；完整表格以 formatted 为准。"
          : (FINANCING_SECTIONS.has(field.name)
            ? "融资字段正文要可直接审核；完整轮次以 formatted.rounds 为准。"
            : "正文要可直接入库，去掉编号标题、网页噪声和重复句。适合表格的信息必须输出标准 Markdown 表格：半角 |、表头分隔行、不要使用全角竖线“｜”或单行伪表格。"),
        "如果用户消息里包含“字段强证据片段”，该片段优先于通用正文，用于补全当前字段。"
      ].join("\n")
    },
    {
      role: "user",
      content: [
        `指定公司名称：${title}`,
        `文件名：${material.title}`,
        `来源优先级：${sourcePriorityText}`,
        `当前字段：${field.name}`,
        `字段要求：${field.instruction}`,
        "",
        "已清洗资料正文：",
        fieldModelInput
      ].join("\n")
    }
  ];
}

function buildFieldGroupMessages({ group, title, material, groupModelInput, sourcePriorityText, buildSystemPrompt }) {
  return [
    {
      role: "system",
      content: [
        buildSystemPrompt(material),
        "",
        "你现在生成一组 Wiki 字段，不要生成整份公司档案。",
        "输出 JSON 对象，顶层键必须是字段名；每个字段值为 {\"text\":\"字段正文\",\"formatted\":可选对象}。",
        "所有字段正文必须使用中文自然语言；公司名、人名、产品名、药品代号、股票代码、URL 可保留原文。",
        buildGeneratedTerminologyInstruction(),
        "只基于来源事实；没有证据时该字段 text 返回空字符串。不要写“当前来源未找到”。",
        "每个非空字段的事实后必须保留已清洗资料正文里对应的 [S#] 原始来源编号；只能使用已有编号，不得编造或删除。",
        "正文要可直接入库，去掉编号标题、网页噪声和重复句。",
        "适合表格的信息必须输出标准 Markdown 表格：半角 |、表头分隔行、不要使用全角竖线“｜”或单行伪表格。",
        group.fields.some((field) => field.name === FINANCIAL_SECTION) ? buildFinancialExtractionInstruction() : "",
        group.fields.some((field) => FINANCING_SECTIONS.has(field.name))
          ? Array.from(FINANCING_SECTIONS).filter((name) => group.fields.some((field) => field.name === name)).map((name) => buildFinancingExtractionInstruction(name, { grouped: true })).join("\n")
          : "",
        "如果用户消息里包含“字段强证据片段”，该片段优先于通用正文，用于补全对应字段。"
      ].filter(Boolean).join("\n")
    },
    {
      role: "user",
      content: [
        `指定公司名称：${title}`,
        `文件名：${material.title}`,
        `来源优先级：${sourcePriorityText}`,
        `当前字段组：${group.name}`,
        "字段要求：",
        group.fields.map((field) => `- ${field.name}：${field.instruction}`).join("\n"),
        "",
        "已清洗资料正文：",
        groupModelInput
      ].join("\n")
    }
  ];
}

module.exports = { buildFieldGroupMessages, buildFieldMessages, createProfileFieldAiService };
