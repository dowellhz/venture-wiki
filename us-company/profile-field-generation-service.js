const { modelServiceFailure } = require("../shared/radar-service-recovery.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { buildCompanyFieldGroups } = require("./profile-prompt-service.js");

function createProfileFieldGenerationService({
  reportCompanyFieldFailure
}) {
  async function generateCompanyFieldsOneByOne({
    fields,
    title,
    material,
    context,
    config,
    apiKey,
    modelInput,
    sourcePriorityText,
    buildSystemPrompt,
    signalWithTimeout,
    appendAuditEvent,
    languageService,
    isAbortError: _isAbortError,
    onFieldResult,
    callCompanyFieldModel
  }) {
    const results = [];
    for (const field of fields) {
      context.signal?.throwIfAborted();
      try {
        const result = await callCompanyFieldModel({
          field,
          title,
          material,
          context,
          config,
          apiKey,
          modelInput,
          sourcePriorityText,
          buildSystemPrompt,
          signalWithTimeout,
          appendAuditEvent,
          languageService
        });
        results.push({ field, result });
        await onFieldResult?.({ field, result });
      } catch (error) {
        if (context.signal?.aborted || error?.code === "conflict" || error?.category === "storage") throw error;
        if (modelServiceFailure(error)) throw error;
        await reportCompanyFieldFailure({ appendAuditEvent, context, title, material, field, error });
      }
    }
    return results;
  }

  async function generateCompanyFieldsByGroup({
    fields,
    title,
    material,
    context,
    config,
    apiKey,
    modelInput,
    sourcePriorityText,
    buildSystemPrompt,
    signalWithTimeout,
    appendAuditEvent,
    languageService,
    isAbortError,
    onFieldResult,
    callCompanyFieldModel,
    callCompanyFieldGroupModel
  }) {
    const audit = createAuditRecorder(appendAuditEvent);
    const groups = buildCompanyFieldGroups(fields);
    const results = [];
    for (const group of groups) {
      context.signal?.throwIfAborted();
      try {
        const groupResult = await callCompanyFieldGroupModel({
          group,
          title,
          material,
          context,
          config,
          apiKey,
          modelInput,
          sourcePriorityText,
          buildSystemPrompt,
          signalWithTimeout,
          appendAuditEvent,
          languageService
        });
        for (const field of group.fields) {
          const item = { field, result: groupResult[field.name] || {} };
          results.push(item);
          await onFieldResult?.(item);
        }
      } catch (error) {
        if (context.signal?.aborted || error?.code === "conflict" || error?.category === "storage") throw error;
        if (modelServiceFailure(error)) throw error;
        await audit.record("model.deepseek.field_group_fallback", {
          actor: "系统",
          file: material.title,
          group: group.name,
          fields: group.fields.map((field) => field.name),
          reason: error.message
        });
        context.reportProgress?.({
          stage: "field-update",
          stageIndex: 2,
          entryTitle: title,
          fieldKind: "group",
          field: group.name,
          before: "",
          after: "",
          status: "failed",
          message: `「${group.name}」分组生成失败，回退为逐字段生成。`,
          detail: error.message
        });
        const fallbackResults = await generateCompanyFieldsOneByOne({
          fields: group.fields,
          title,
          material,
          context,
          config,
          apiKey,
          modelInput,
          sourcePriorityText,
          buildSystemPrompt,
          signalWithTimeout,
          appendAuditEvent,
          languageService,
          isAbortError,
          onFieldResult,
          callCompanyFieldModel
        });
        results.push(...fallbackResults);
      }
    }
    return results;
  }

  return { generateCompanyFieldsByGroup, generateCompanyFieldsOneByOne };
}

module.exports = { createProfileFieldGenerationService };
