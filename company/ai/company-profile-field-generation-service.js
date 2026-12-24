"use strict";

const { observeModelCall } = require("../../ai/public.js");
const { createAuditRecorder } = require("../../shared/service-decorators.js");
const { buildCompanyFieldGroups } = require("./company-profile-prompt-service.js");
const {
  createCompanyProfileRecoveryPolicy,
  isModelTimeoutError
} = require("./company-profile-model-policy.js");

function createCompanyProfileFieldGenerationService({
  reportCompanyFieldFailure,
  fieldContentValidationService = null,
  fieldFallbackService = null
}) {
  async function generateCompanyFieldsOneByOne(params) {
    const {
      fields,
      title,
      material,
      context,
      onFieldResult,
      callCompanyFieldModel
    } = params;
    const recoveryPolicy = params.recoveryPolicy || createCompanyProfileRecoveryPolicy();
    const results = [];
    for (const field of fields) {
      if (!recoveryPolicy.canAttempt()) {
        await reportCircuitSkipped({ ...params, field });
        const recovered = await recoverField({ ...params, field }, "model_circuit_open");
        if (recovered) {
          const item = { field, result: recovered };
          results.push(item);
          await onFieldResult?.(item);
        }
        continue;
      }
      let generated;
      try {
        generated = await callCompanyFieldModel({ field, ...modelCallParams(params) });
        recoveryPolicy.recordSuccess();
      } catch (error) {
        if (context.signal?.aborted && params.isAbortError(error)) throw error;
        const state = recoveryPolicy.recordFailure(error);
        await observeModelCall(context, "COMPANY_FIELD_FAILURE_REPORT_FAILED", () => reportCompanyFieldFailure({
          appendAuditEvent: params.appendAuditEvent,
          context,
          title,
          material,
          field,
          error
        }));
        await reportCircuitOpened({ ...params, state, error, field: field.name });
        const recovered = await recoverField({ ...params, field }, error.message);
        if (recovered) {
          const item = { field, result: recovered };
          results.push(item);
          await onFieldResult?.(item);
        }
        continue;
      }
      const result = await validateAndRepairField({
        ...params,
        field,
        result: generated,
        recoveryPolicy
      });
      const item = { field, result };
      results.push(item);
      await onFieldResult?.(item);
    }
    await params.onGenerationState?.(recoveryPolicy.snapshot());
    return results;
  }

  async function generateCompanyFieldsByGroup(params) {
    const {
      fields,
      title,
      material,
      context,
      onFieldResult,
      callCompanyFieldGroupModel
    } = params;
    const audit = createAuditRecorder(params.appendAuditEvent);
    const groups = buildCompanyFieldGroups(fields);
    const recoveryPolicy = createCompanyProfileRecoveryPolicy();
    const results = [];
    for (const group of groups) {
      if (!recoveryPolicy.canAttempt()) {
        await reportCircuitSkipped({ ...params, group });
        for (const field of group.fields) {
          const recovered = await recoverField({ ...params, field }, "model_circuit_open");
          if (!recovered) continue;
          const item = { field, result: recovered };
          results.push(item);
          await onFieldResult?.(item);
        }
        continue;
      }
      let groupResult;
      try {
        groupResult = await callCompanyFieldGroupModel({ group, ...modelCallParams(params) });
        recoveryPolicy.recordSuccess();
      } catch (error) {
        if (context.signal?.aborted && params.isAbortError(error)) throw error;
        const state = recoveryPolicy.recordFailure(error);
        const fallbackFields = recoveryPolicy.selectGroupFallbackFields(group.fields, error, {
          targeted: context.restrictAnalysisToTargetFields === true
        });
        const fallbackEvent = fallbackFields.length
          ? "model.deepseek.field_group_fallback"
          : "model.deepseek.field_group_fallback_skipped";
        await observeModelCall(context, "COMPANY_ANALYSIS_AUDIT_FAILED", () => audit.record(fallbackEvent, {
          actor: "系统",
          file: material.title,
          group: group.name,
          fields: group.fields.map((field) => field.name),
          fallbackFields: fallbackFields.map((field) => field.name),
          timeout: isModelTimeoutError(error),
          reason: error.message
        }));
        await observeModelCall(context, "COMPANY_ANALYSIS_PROGRESS_FAILED", () => context.reportProgress?.({
          stage: "field-update",
          stageIndex: 2,
          entryTitle: title,
          fieldKind: "group",
          field: group.name,
          before: "",
          after: "",
          status: "failed",
          message: fallbackFields.length
            ? `「${group.name}」分组生成失败，仅回退 ${fallbackFields.length} 个关键事实字段。`
            : `「${group.name}」分组生成失败，已停止追加模型恢复请求。`,
          detail: error.message
        }));
        await reportCircuitOpened({ ...params, state, error, field: group.name });
        if (!fallbackFields.length) continue;
        const fallbackResults = await generateCompanyFieldsOneByOne({
          ...params,
          fields: fallbackFields,
          recoveryPolicy
        });
        results.push(...fallbackResults);
        continue;
      }
      for (const field of group.fields) {
        const result = await validateAndRepairField({
          ...params,
          field,
          result: groupResult[field.name] || {},
          recoveryPolicy
        });
        const item = { field, result };
        results.push(item);
        await onFieldResult?.(item);
      }
    }
    await params.onGenerationState?.(recoveryPolicy.snapshot());
    return results;
  }

  async function validateAndRepairField(params) {
    const context = params.context;
    const { field, result, material, recoveryPolicy } = params;
    if (!fieldContentValidationService?.validate) {
      return hasFieldContent(result)
        ? result
        : (await recoverField(params, "empty_model_result") || result);
    }
    const first = fieldContentValidationService.validate({
      field,
      result,
      sourceText: material.text,
      attempt: 1
    });
    if (first.action === "accept") {
      return hasFieldContent(result)
        ? result
        : (await recoverField(params, "empty_model_result") || result);
    }
    if (!recoveryPolicy.shouldRepairValidation({
      field,
      validation: first,
      targeted: params.context?.restrictAnalysisToTargetFields === true
    })) {
      const finalized = finalizeInvalidField(fieldContentValidationService, { field, result, sourceText: material.text });
      return (await recoverField(params, first.reason)) || finalized;
    }
    let repaired;
    try {
      repaired = await params.callCompanyFieldModel({
        field,
        ...modelCallParams({
          ...params,
          material: { ...material, fieldValidationFeedback: first.reason }
        })
      });
      recoveryPolicy.recordSuccess();
    } catch (error) {
      if (params.context.signal?.aborted && params.isAbortError(error)) throw error;
      const state = recoveryPolicy.recordFailure(error);
      await observeModelCall(context, "COMPANY_FIELD_FAILURE_REPORT_FAILED", () => reportCompanyFieldFailure({
        appendAuditEvent: params.appendAuditEvent,
        context: params.context,
        title: params.title,
        material,
        field,
        error
      }));
      await reportCircuitOpened({ ...params, state, error, field: field.name });
      const finalized = finalizeInvalidField(fieldContentValidationService, {
        field,
        result,
        sourceText: material.text,
        repairFailure: error.message
      });
      return (await recoverField(params, error.message)) || finalized;
    }
    const finalized = finalizeInvalidField(fieldContentValidationService, {
      field,
      result: repaired,
      sourceText: material.text
    });
    return hasFieldContent(finalized)
      ? finalized
      : (await recoverField(params, finalized.fieldValidation?.reason || first.reason) || finalized);
  }

  async function recoverField(params, reason) {
    const context = params.context;
    if (!fieldFallbackService?.recover) return null;
    const recovered = await fieldFallbackService.recover({
      field: params.field,
      material: params.material,
      reason
    });
    if (!hasFieldContent(recovered)) return null;
    const audit = createAuditRecorder(params.appendAuditEvent);
    await observeModelCall(context, "COMPANY_ANALYSIS_AUDIT_FAILED", () => audit.record("model.company_field.structured_fallback", {
      actor: "系统",
      file: params.material?.title || "",
      companyName: params.material?.companyName || params.title || "",
      field: params.field?.name || "",
      recoveryKind: recovered.fieldRecovery?.kind || "structured_fallback",
      sourceUrl: recovered.fieldRecovery?.sourceUrl || "",
      reason: reason || ""
    }));
    return recovered;
  }

  return { generateCompanyFieldsByGroup, generateCompanyFieldsOneByOne };
}

function finalizeInvalidField(fieldContentValidationService, { field, result, sourceText, repairFailure = "" }) {
  const final = fieldContentValidationService.validate({
    field,
    result,
    sourceText,
    attempt: 2
  });
  if (final.action === "accept") return result;
  return {
    text: "",
    formatted: undefined,
    formattedSections: undefined,
    fieldValidation: repairFailure ? { ...final, repairFailure } : final
  };
}

function hasFieldContent(result = {}) {
  return Boolean(
    String(result?.text || "").trim()
    || result?.formatted
    || result?.formattedSections
  );
}

function modelCallParams(params) {
  return {
    title: params.title,
    material: params.material,
    context: params.context,
    config: params.config,
    apiKey: params.apiKey,
    modelInput: params.modelInput,
    sourcePriorityText: params.sourcePriorityText,
    buildSystemPrompt: params.buildSystemPrompt,
    signalWithTimeout: params.signalWithTimeout,
    appendAuditEvent: params.appendAuditEvent,
    languageService: params.languageService
  };
}

async function reportCircuitOpened({ appendAuditEvent, context, material, state, error, field }) {
  if (!state?.opened) return;
  const audit = createAuditRecorder(appendAuditEvent);
  const budgetExceeded = state.budgetExceeded === true;
  await observeModelCall(context, "COMPANY_ANALYSIS_AUDIT_FAILED", () => audit.record(budgetExceeded
    ? "model.deepseek.company_profile_budget_exhausted"
    : "model.deepseek.company_profile_circuit_open", {
    actor: "系统",
    file: material.title,
    field,
    consecutiveTimeouts: state.consecutiveTimeouts,
    maxConsecutiveTimeouts: state.maxConsecutiveTimeouts,
    reason: error.message
  }));
  await observeModelCall(context, "COMPANY_ANALYSIS_PROGRESS_FAILED", () => context.reportProgress?.({
    stage: "field-update",
    stageIndex: 2,
    fieldKind: "circuit_breaker",
    field,
    status: "failed",
    message: budgetExceeded
      ? "公司生成已达到本轮时间预算，停止追加模型请求并保留已有内容。"
      : `模型连续超时 ${state.consecutiveTimeouts} 次，已停止本轮剩余生成并保留已有内容。`,
    detail: error.message
  }));
}

async function reportCircuitSkipped({ appendAuditEvent, context, material, field, group }) {
  const name = group?.name || field?.name || "剩余字段";
  const audit = createAuditRecorder(appendAuditEvent);
  const budgetExceeded = context.companyGenerationBudget?.expired?.() === true;
  await observeModelCall(context, "COMPANY_ANALYSIS_AUDIT_FAILED", () => audit.record(budgetExceeded
    ? "model.deepseek.company_profile_budget_skip"
    : "model.deepseek.company_profile_circuit_skip", {
    actor: "系统",
    file: material.title,
    field: name,
    reason: budgetExceeded ? "company_generation_time_budget" : "consecutive_model_timeouts"
  }));
  await observeModelCall(context, "COMPANY_ANALYSIS_PROGRESS_FAILED", () => context.reportProgress?.({
    stage: "field-update",
    stageIndex: 2,
    fieldKind: group ? "group" : "section",
    field: name,
    status: "skipped",
    message: `已跳过「${name}」及后续模型请求，已有内容将继续进入质量审计。`,
    detail: budgetExceeded ? "公司生成时间预算已用尽" : "连续模型超时熔断"
  }));
}

module.exports = { createCompanyProfileFieldGenerationService };
