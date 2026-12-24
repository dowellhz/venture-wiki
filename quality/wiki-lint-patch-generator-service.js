"use strict";

const { createModelResultCheckpoint } = require("../ai/public.js");
const { Result } = require("../shared/result.js");
const { createPatchInputBinding } = require("./wiki-lint-patch-input-binding.js");
const { executeModelRequest } = require("../ai/public.js");
const { getRuntimeEnvValue } = require("../shared/runtime-config.js");
const { recordTokenUsage } = require("../shared/token-usage-service.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { evaluatePatchQuality, filterPatchByQuality } = require("./wiki-lint-patch-quality-service.js");
const { buildFieldRequirementPrompt } = require("./wiki-lint-field-requirements.js");
const {
  clipText,
  normalizeEntryForPrompt,
  normalizeFieldCandidate,
  normalizePatch,
  normalizePatchPath,
  normalizeRetrievedMaterialsForPrompt,
  normalizeTargetField,
  rawOperationCount,
  readEntryPath
} = require("./wiki-lint-patch-normalizer.js");

function createWikiLintPatchGeneratorService({
  getModelConfig = () => ({}),
  appendAuditEvent = async () => {},
  fetchImpl = global.fetch,
  signalWithTimeout = defaultSignalWithTimeout,
  timeoutMs = Number(getRuntimeEnvValue("WIKI_LINT_PATCH_TIMEOUT_MS") || 45000)
} = {}) {
  const auditRecorder = createAuditRecorder(appendAuditEvent);

  async function generatePatch(plan = {}, researchBundle = {}, context = {}) {
    context.signal?.throwIfAborted();
    if (context.modelCallBudget && (typeof context.checkpoint !== "function" || !context.radarBusinessTaskId)) {
      throw new Error("预算内修复需要持久化 checkpoint 与稳定业务身份");
    }
    plan = structuredClone(plan);
    researchBundle = structuredClone(researchBundle);
    const entry = structuredClone(context.entry || {});
    const sources = structuredClone(context.sources || []);
    const inputBinding = createPatchInputBinding(entry, researchBundle, sources);
    if ((researchBundle.sources || []).some(source => source.kind === "existing_source" && !sources.some(item => item.id === source.sourceId))) {
      return Result.fail("研究引用的站内来源缺少原始版本", { code: "LINT_SOURCE_VERSION_REQUIRED", patch: null,
        quality: evaluatePatchQuality(null, plan, researchBundle) });
    }
    const config = getModelConfig(null, "main");
    const apiKey = config.apiKey || getRuntimeEnvValue("DEEPSEEK_API_KEY") || "";
    const messages = buildPatchMessages(plan, researchBundle, entry);
    const checkpoint = createModelResultCheckpoint({ context, config, messages, requireConfirmation: true,
      namespace: "wikiLintPatch", stage: "generated", artifactKey: "modelResult", designVersion: "wiki-lint-patch-v1",
      inputRevisionData: { plan, inputBinding }, validate: value => {
        if (!value || typeof value.rawContent !== "string" || !value.rawObject || typeof value.rawObject !== "object" || Array.isArray(value.rawObject)) {
          throw new Error("修复模型 checkpoint 结构无效");
        }
      }
    });
    const restored = checkpoint?.restore();
    if (!restored && ((!apiKey && config.requiresApiKey !== false) || typeof fetchImpl !== "function")) {
      return Result.fail("model is not configured", {
        code: "WIKI_LINT_MODEL_UNAVAILABLE",
        retryable: false,
        patch: null,
        quality: evaluatePatchQuality(null, plan, researchBundle)
      });
    }
    const auditMeta = { findingId: plan.findingId, strategy: plan.strategy };
    const result = restored ? { value: restored } : await executeModelRequest({
      config,
      apiKey,
      label: "Wiki lint AI remediation patch",
      operation: "wiki_lint_ai_patch",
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
      httpErrorLabel: "Wiki lint patch",
      beforeSuccessSettlement: checkpoint
        ? ({ value }) => checkpoint.save(value).catch(error => {
          throw Object.assign(error, { code: "WIKI_LINT_PATCH_CHECKPOINT_UNCONFIRMED" });
        })
        : undefined,
      parseResponse: (payload) => {
        const rawContent = payload.choices?.[0]?.message?.content || "{}";
        return { rawContent, rawObject: parseJsonObject(rawContent) };
      }
    });
    context.signal?.throwIfAborted();
    const { rawContent, rawObject } = result.value;
    const normalizedPatch = normalizePatch(rawObject, plan);
    const initialQuality = evaluatePatchQuality(normalizedPatch, plan, researchBundle, entry);
    const patch = filterPatchByQuality(normalizedPatch, initialQuality);
    if (patch) patch.inputBinding = inputBinding;
    const quality = patch ? evaluatePatchQuality(patch, plan, researchBundle, entry) : initialQuality;
    if (!quality.passed) {
      await auditRecorder.record("wiki.lint.patch.rejected", {
        actor: "DeepSeek",
        findingId: plan.findingId,
        strategy: plan.strategy,
        failures: quality.failures,
        rawOperationCount: rawOperationCount(rawObject),
        normalizedOperationCount: patch?.operations?.length || 0,
        rawContent: clipText(rawContent, 1000)
      });
    }
    return {
      ok: Boolean(patch) && quality.passed,
      patch,
      quality,
      candidate: normalizeFieldCandidate(rawObject, plan),
      error: quality.failures.join(";")
    };
  }

  return { generatePatch };
}

function buildPatchMessages(plan = {}, researchBundle = {}, entry = {}) {
  const targetField = normalizeTargetField(plan);
  return [
    {
      role: "system",
      content: [
        "你是企业知识库字段修补器。你一次只修一个字段，只能根据给定字段要求和 retrievedMaterials 生成候选。",
        "必须输出 JSON 对象：{\"fieldCandidate\":{...},\"qualitySelfCheck\":{...}}。",
        "fieldCandidate.status 只能是 candidate 或 no_patch。",
        "fieldCandidate.operation 只能是 set、append、replace；no_patch 时 operation、after、claims、sourceRefs 为空。",
        "candidate 时 fieldCandidate.confidence 必须是 0 到 1 的数字，表示证据直接支持该字段的置信度。",
        "fieldCandidate.field 必须等于 targetField，不得修改其他字段。",
        "set 只用于当前字段为空或占位且证据能直接补全。",
        "append 只写新增片段，不要重复 currentValue；适合新增一条可证实事实。",
        "replace 只有在完整保留 currentValue 的重要事实并明显更准确/更完整时才能使用。",
        "每个 claims[] 都必须包含 text、sourceRef、quote；quote 必须逐字来自 retrievedMaterials。",
        "sourceRefs 必须引用 retrievedMaterials 中的 sourceRef 或 url。",
        "不要输出待补充、待核验、未披露、暂无、不详等占位内容。",
        "如果证据不足、字段要求不满足、会丢失原重要事实，输出 no_patch 并说明原因。",
        "严禁用工商身份、股东、高管等信息推断 CEO 或创始团队；必须满足 fieldRequirement 的证据要求。"
      ].join("\n")
    },
    {
      role: "user",
      content: JSON.stringify({
        plan: {
          findingId: plan.findingId,
          category: plan.category,
          targetId: plan.targetId,
          title: plan.title,
          targetField,
          riskLevel: plan.riskLevel,
          autoApplyPolicy: plan.autoApplyPolicy
        },
        fieldRequirement: buildFieldRequirementPrompt(targetField),
        currentField: {
          field: targetField,
          value: readEntryPath(entry, targetField)
        },
        entryContext: normalizeEntryForPrompt(entry, targetField),
        retrievedMaterials: normalizeRetrievedMaterialsForPrompt(researchBundle)
      }, null, 2)
    }
  ];
}

function parseJsonObject(text) {
  try {
    const parsed = JSON.parse(String(text || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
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
  createWikiLintPatchGeneratorService,
  buildPatchMessages,
  normalizePatch,
  normalizeFieldCandidate,
  normalizeRetrievedMaterialsForPrompt,
  evaluatePatchQuality,
  rawOperationCount,
  normalizePatchPath,
  filterPatchByQuality
};
