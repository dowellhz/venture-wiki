const { createAuditRecorder } = require("../shared/service-decorators.js");

async function buildModelInputWithTimeout(material, context, helpers) {
  const timeoutMs = Number(helpers.readRuntimeEnv?.("RAG_MODEL_INPUT_TIMEOUT_MS") || 20000);
  const audit = helpers.audit || createAuditRecorder(helpers.appendAuditEvent);
  let timeout = null;
  try {
    return await Promise.race([
      helpers.buildModelInput(material, { ...context, signal: context.signal }),
      new Promise((_, reject) => {
        timeout = setTimeout(() => {
          reject(new Error(`RAG model input timeout after ${timeoutMs}ms`));
        }, timeoutMs);
      })
    ]);
  } catch (error) {
    if (context.signal?.aborted) throw error;
    await audit.record("rag.model_input.fallback", {
      actor: "RAG",
      title: material.title || "",
      companyName: material.companyName || "",
      reason: error.message
    });
    context.reportProgress?.({
      stage: "rag-fallback",
      stageIndex: 2,
      message: `RAG 证据构建超时，正在用正文继续生成「${material.title || "未命名资料"}」。`,
      detail: error.message
    });
    return helpers.normalizeInput(material.text || "");
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

module.exports = { buildModelInputWithTimeout };
