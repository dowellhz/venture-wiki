"use strict";

function inspectResearchExecution(value = {}) {
  const messages = collectSupervisorMessages(value);
  if (!messages.length) {
    return {
      observable: false,
      pendingToolCalls: [],
      researchComplete: false,
      failedToolCalls: [],
      successfulResearchCalls: 0
    };
  }
  const researchCalls = messages.flatMap(messageToolCalls)
    .filter((call) => call.name === "ConductResearch");
  const toolCallNames = new Map(
    messages.flatMap(messageToolCalls).map((call) => [call.id, call.name])
  );
  const toolResults = messages.map((message) => toolResult(message, toolCallNames)).filter(Boolean);
  const completedCallIds = new Set(toolResults.map((result) => result.id).filter(Boolean));
  const pendingToolCalls = researchCalls
    .filter((call) => call.name === "ConductResearch" && !completedCallIds.has(call.id));
  const failedToolCalls = toolResults
    .filter((result) => result.name === "ConductResearch" && isFailedResearchResult(result.content))
    .map(({ id, name, content }) => ({ id, name, error: content.slice(0, 300) }));
  const failedIds = new Set(failedToolCalls.map((call) => call.id));
  return {
    observable: true,
    pendingToolCalls,
    failedToolCalls,
    successfulResearchCalls: researchCalls.filter((call) => (
      completedCallIds.has(call.id) && !failedIds.has(call.id)
    )).length,
    researchComplete: messages.flatMap(messageToolCalls)
      .some((call) => call.name === "ResearchComplete")
  };
}

function collectSupervisorMessages(value) {
  const direct = value?.values?.supervisor_messages || value?.supervisor_messages;
  return Array.isArray(direct) ? direct.filter(Boolean) : [];
}

function messageToolCalls(message = {}) {
  const calls = message.tool_calls || message.toolCalls || message.additional_kwargs?.tool_calls || [];
  return (Array.isArray(calls) ? calls : []).map((call) => ({
    id: String(call?.id || call?.tool_call_id || "").trim(),
    name: String(call?.name || call?.function?.name || "").trim()
  })).filter((call) => call.id && call.name);
}

function toolResult(message = {}, toolCallNames = new Map()) {
  const id = String(message.tool_call_id || message.toolCallId || "").trim();
  if (!id) return null;
  return {
    id,
    name: String(message.name || toolCallNames.get(id) || "").trim(),
    content: messageContent(message.content)
  };
}

function messageContent(content) {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content.map((item) => (
    typeof item === "string" ? item : String(item?.text || item?.content || "")
  )).filter(Boolean).join("\n").trim();
}

function isFailedResearchResult(content = "") {
  return /^(?:Error executing delegated research|Error synthesizing research report|Error executing tool|Error:\s*Did not run this research)/i
    .test(String(content || "").trim());
}

module.exports = {
  inspectResearchExecution,
  isFailedResearchResult
};
