const { getRuntimeEnvValue } = require("../shared/runtime-config.js");
async function traceModelPrompt(appendAuditEvent, { operation = "", label = "", meta = {}, messages = [] } = {}) {
  if (!modelPromptTraceEnabled() || typeof appendAuditEvent !== "function") return;
  await appendAuditEvent("model.prompt_trace.request", {
    actor: "模型调试",
    operation,
    label,
    meta,
    messages: messages.map((message) => ({
      role: message.role || "",
      content: truncatePromptTrace(message.content)
    }))
  });
}

async function traceModelResponse(appendAuditEvent, { operation = "", label = "", meta = {}, payload = {} } = {}) {
  if (!modelPromptTraceEnabled() || typeof appendAuditEvent !== "function") return;
  await appendAuditEvent("model.prompt_trace.response", {
    actor: "模型调试",
    operation,
    label,
    meta,
    content: truncatePromptTrace(payload?.choices?.[0]?.message?.content || ""),
    usage: payload?.usage || null
  });
}

function modelPromptTraceEnabled() {
  return String(getRuntimeEnvValue("MODEL_PROMPT_TRACE_ENABLED") || "").trim() === "1";
}

function truncatePromptTrace(value) {
  const configuredMaxLength = Number(getRuntimeEnvValue("MODEL_PROMPT_TRACE_MAX_CHARS") || 12000);
  const maxLength = Number.isFinite(configuredMaxLength) ? Math.max(1000, configuredMaxLength) : 12000;
  const text = String(value || "");
  return text.length > maxLength ? `${text.slice(0, maxLength)}\n...[truncated ${text.length - maxLength} chars]` : text;
}

module.exports = {
  traceModelPrompt,
  traceModelResponse,
  modelPromptTraceEnabled,
  truncatePromptTrace
};
