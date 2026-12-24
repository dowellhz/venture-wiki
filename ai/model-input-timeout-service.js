"use strict";

const { createAuditRecorder } = require("../shared/service-decorators.js");
const { observeModelCall, recordModelCallWarnings } = require("../shared/model-call-observation.js");
const { limitTimeoutToOperationBudget } = require("../shared/operation-time-budget.js");

async function buildModelInputWithTimeout(material, context, helpers) {
  const audit = helpers.audit || createAuditRecorder(helpers.appendAuditEvent);
  let timeout = null;
  let workingMaterial;
  let warningsRetained = false;
  const warningOffset = material.modelCheckpointWarnings?.length || 0;
  function retainWarnings() {
    if (warningsRetained) return;
    warningsRetained = true;
    recordModelCallWarnings(context, structuredClone((workingMaterial?.modelCheckpointWarnings || []).slice(warningOffset)));
  }
  const controller = new AbortController();
  let rejectAbort;
  const cancelled = new Promise((_, reject) => { rejectAbort = reject; });
  const abort = () => {
    const error = context.signal?.reason || new DOMException("RAG input cancelled", "AbortError");
    controller.abort(error);
    rejectAbort(error);
  };
  try {
    const timeoutMs = limitTimeoutToOperationBudget(
      context,
      Number(helpers.readRuntimeEnv?.("RAG_MODEL_INPUT_TIMEOUT_MS") || 20000)
    );
    // Work on an isolated material: a provider may ignore cancellation and finish late.
    workingMaterial = structuredClone(material);
    context.signal?.addEventListener?.("abort", abort, { once: true });
    const result = await Promise.race([
      cancelled,
      Promise.resolve().then(() => {
        if (context.signal?.aborted) abort();
        controller.signal.throwIfAborted();
        return helpers.buildModelInput(workingMaterial, { ...context, signal: controller.signal });
      }),
      new Promise((_, reject) => {
        timeout = setTimeout(() => {
          const error = new Error(`RAG model input timeout after ${timeoutMs}ms`);
          reject(error);
          controller.abort(error);
        }, timeoutMs);
      })
    ]);
    controller.signal.throwIfAborted();
    retainWarnings();
    Object.assign(material, workingMaterial);
    return result;
  } catch (error) {
    retainWarnings();
    if (context.signal?.aborted) throw error;
    await observeModelCall(context, "RAG_INPUT_AUDIT_FAILED", () => audit.record("rag.model_input.fallback", {
      actor: "RAG",
      title: material.title || "",
      companyName: material.companyName || "",
      reason: error.message
    }));
    await observeModelCall(context, "RAG_INPUT_PROGRESS_FAILED", () => context.reportProgress?.({
      stage: "rag-fallback",
      stageIndex: 2,
      message: `RAG 证据构建超时，正在用正文继续生成「${material.title || "未命名资料"}」。`,
      detail: error.message
    }));
    return helpers.normalizeInput(material.text || "");
  } finally {
    if (timeout) clearTimeout(timeout);
    context.signal?.removeEventListener?.("abort", abort);
  }
}

module.exports = { buildModelInputWithTimeout };
