"use strict";

const {
  createModelResultCheckpoint,
  executeModelRequest,
  parseModelJsonObject,
  resolveModelRequestUrl: modelRequestUrl
} = require("../ai/public.js");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { MODEL_CHECKPOINTS } = require("./relation-model-checkpoint-contract.js");
const { Result } = require("../shared/result.js");
const { recordTokenUsage } = require("../shared/token-usage-service.js");
const { normalizeExtractedRelations } = require("./relation-extraction-normalizer.js");

function createContentRelationExtractionAiService({
  getModelConfig,
  appendAuditEvent = async () => {},
  signalWithTimeout,
  fetchImpl = (...args) => fetch(...args),
  timeoutMs = 25_000,
  recordUsage = recordTokenUsage
} = {}) {
  function isEnabled() {
    const config = getModelConfig?.() || {};
    return Boolean(
      String(config.baseUrl || "").trim()
      && String(config.model || "").trim()
      && (String(config.apiKey || "").trim() || config.requiresApiKey === false)
    );
  }

  async function extractRelations(material = {}, context = {}) {
    const config = getModelConfig?.() || {};
    const apiKey = String(config.apiKey || "").trim();
    const messages = buildExtractionMessages(material);
    const definition = MODEL_CHECKPOINTS.ai_relation_extraction_v1;
    const checkpoint = createModelResultCheckpoint({ context, config, messages,
      taskId: context.modelCheckpointTaskId, namespace: definition.namespace,
      stage: definition.stage, artifactKey: definition.artifact, designVersion: "relation-extraction-model-v1",
      requireConfirmation: true, validate: value => {
        if (!Array.isArray(value) || stableSerialize(normalizeExtractedRelations({ relations: value }, material)) !== stableSerialize(value)) {
          throw new Error("关系抽取 checkpoint 与来源证据不符");
        }
      } });
    context.signal?.throwIfAborted?.();
    const restored = checkpoint?.restore();
    if (restored) return Result.ok({ model: config.model || "", relations: restored });
    if (!isEnabled() || (!apiKey && config.requiresApiKey !== false)) {
      return Result.ok({ skipped: true, reason: "model-not-configured", relations: [] });
    }
    const auditMeta = { entryId: material.entryId || "" };
    const result = await executeModelRequest({
      config,
      apiKey,
      label: "内容关系抽取",
      operation: "content_relation_extraction",
      messages,
      temperature: 0,
      responseFormat: { type: "json_object" },
      timeoutMs,
      context,
      signalWithTimeout,
      appendAuditEvent,
      fetchImpl,
      modelRequestUrl,
      recordUsage,
      auditMeta,
      usage: { type: "内容关系", meta: auditMeta },
      httpErrorLabel: "Content relation extraction",
      beforeSuccessSettlement: checkpoint
        ? ({ value }) => checkpoint.save(value).catch(error => {
          throw Object.assign(error, { code: "CONTENT_RELATION_CHECKPOINT_UNCONFIRMED" });
        })
        : undefined,
      parseResponse: (payload) => normalizeExtractedRelations(parseModelJsonObject(
        payload.choices?.[0]?.message?.content || "{}", {
          errorMessage: "Content relation extraction response is not JSON"
        }), material)
    });
    return Result.ok({ model: config.model || "", relations: result.value });
  }

  return { extractRelations, isEnabled };
}

function buildExtractionMessages(material = {}) {
  const isCompany = material.displayType === "company";
  return [{
    role: "system",
    content: [isCompany
      ? "你从企业知识库公司条目中抽取可核验的业务关系。"
      : "你从企业知识库报告中抽取可核验的内容关系。",
      isCompany
        ? "只允许 predicate: company_uses_technology, company_offers_product, company_competes_with_company, company_has_customer, company_targets_customer_segment。"
        : "只允许 predicate: report_discusses_topic, report_mentions_company, report_mentions_person, report_analyzes_funding_event, report_mentions_technology, report_mentions_standard。",
      "每条关系必须给出原文中连续出现的短 quote，并准确填写 quote 所在 section。",
      isCompany
        ? "竞品和客户只有在材料明确表达该关系时才抽取；具名企业客户用 company_has_customer，客户类型用 company_targets_customer_segment。不要把合作伙伴、投资方或举例对象当成客户或竞品。"
        : "人物只能抽取报告明确提及，不推断任职或创始关系。融资事件只有在报告明确分析某一具名融资事件时使用 report_analyzes_funding_event，不把泛化融资讨论当成事件。",
      "不要根据常识补充，不要推断投资、任职或融资事实。",
      "objectLabel 使用材料原文中的正式名称。无法找到逐字证据时不要输出。",
      "返回 JSON: {\"relations\":[{\"predicate\":\"...\",\"objectLabel\":\"...\",\"section\":\"...\",\"quote\":\"...\",\"confidence\":0.0,\"reason\":\"...\"}]}"
    ].join("\n")
  }, {
    role: "user",
    content: JSON.stringify({
      entryId: material.entryId || "",
      title: material.title || "",
      displayType: material.displayType || "",
      sections: material.sections || {}
    })
  }];
}

module.exports = {
  buildExtractionMessages,
  createContentRelationExtractionAiService
};
