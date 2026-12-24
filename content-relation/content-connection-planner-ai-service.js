"use strict";

const {
  createModelResultCheckpoint,
  executeModelRequest,
  parseModelJsonObject,
  resolveModelRequestUrl: modelRequestUrl
} = require("../ai/public.js");
const { MODEL_CHECKPOINTS } = require("./relation-model-checkpoint-contract.js");
const { Result } = require("../shared/result.js");
const { recordTokenUsage } = require("../shared/token-usage-service.js");

function createContentConnectionPlannerAiService({
  getModelConfig,
  appendAuditEvent = async () => {},
  signalWithTimeout,
  fetchImpl = (...args) => fetch(...args),
  timeoutMs = 30_000,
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

  async function planConnections(input = {}, context = {}) {
    const config = getModelConfig?.() || {};
    const apiKey = String(config.apiKey || "").trim();
    const messages = buildPlannerMessages(input);
    const definition = MODEL_CHECKPOINTS.content_connection_planner_v1;
    const checkpoint = createModelResultCheckpoint({ context, config, messages,
      taskId: context.modelCheckpointTaskId, namespace: definition.namespace,
      stage: definition.stage, artifactKey: definition.artifact, designVersion: "content-connection-model-v1",
      requireConfirmation: true, validate: value => {
        if (!Array.isArray(value) || value.length > 5) throw new Error("内容连接 checkpoint 无效或超过上限");
      } });
    context.signal?.throwIfAborted?.();
    const restored = checkpoint?.restore();
    if (restored) return Result.ok({ model: config.model || "", connections: restored });
    if (!isEnabled() || (!apiKey && config.requiresApiKey !== false)) {
      return Result.ok({ skipped: true, reason: "model-not-configured", connections: [] });
    }
    const auditMeta = { entryId: input.owner?.entryId || "" };
    const result = await executeModelRequest({
      config,
      apiKey,
      label: "内容关联审计",
      operation: "content_connection_planning",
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
      httpErrorLabel: "Content connection planner",
      beforeSuccessSettlement: checkpoint
        ? ({ value }) => checkpoint.save(value).catch(error => {
          throw Object.assign(error, { code: "CONTENT_CONNECTION_CHECKPOINT_UNCONFIRMED" });
        })
        : undefined,
      parseResponse: (payload) => {
        const parsed = parseModelJsonObject(payload.choices?.[0]?.message?.content || "{}", {
          errorMessage: "Content connection planner response is not JSON"
        });
        return Array.isArray(parsed.connections) ? parsed.connections : [];
      }
    });
    return Result.ok({ model: config.model || "", connections: result.value });
  }

  return { isEnabled, planConnections };
}

function buildPlannerMessages(input = {}) {
  return [{
    role: "system",
    content: [
      "你是企业知识库的内容关联审计器。你的任务不是找相似文本，而是判断两篇内容之间是否存在对读价值。",
      "只能从候选列表选择 targetEntryId，禁止创造或改写 ID。",
      "只允许 predicate: content_supplements_content, content_updates_content, content_compares_with_content, content_applies_content, content_explains_content, content_contradicts_content, report_contextualizes_company。",
      "每条关系必须同时提供来源条目和目标条目的逐字短引文及准确 section；无法提供双端证据时不要输出。",
      "updates 表示新内容明确更新旧结论或数据；supplements 表示补充缺失视角；applies 表示应用目标方法；explains 表示解释目标事实；compares 表示明确可对比；contradicts 只用于无法安全自动消解的实质冲突。",
      "report_contextualizes_company 只用于来源报告对候选公司的具体市场、技术、产品或事件提供直接解释价值，不能仅因公司属于该行业而建立。",
      "不要因为主题相近、出现相同公司名或检索分数高就建立关系。允许返回空数组，最多返回 5 条。",
      "返回 JSON: {\"connections\":[{\"targetEntryId\":\"...\",\"predicate\":\"...\",\"sourceSection\":\"...\",\"sourceQuote\":\"...\",\"targetSection\":\"...\",\"targetQuote\":\"...\",\"confidence\":0.0,\"reason\":\"...\"}]}"
    ].join("\n")
  }, {
    role: "user",
    content: JSON.stringify(input)
  }];
}

module.exports = {
  buildPlannerMessages,
  createContentConnectionPlannerAiService
};
