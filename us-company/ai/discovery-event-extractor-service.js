"use strict";

const { executeCompanyModelRequest } = require("../../ai/public.js");
const { recordTokenUsage } = require("../../shared/token-usage-service.js");
const { buildDiscoveryEventExtractionMessages } = require("../prompts/discovery-event-extraction-prompt.js");
const { normalizeDiscoveryEventExtraction } = require("./discovery-event-extraction-normalizer.js");

function createUsRadarDiscoveryEventExtractorService({
  getModelConfig,
  appendAuditEvent,
  signalWithTimeout,
  modelRequestUrl,
  parseJsonObject,
  fetchImpl = (...args) => fetch(...args),
  readRuntimeEnv = () => "",
  recordUsage = recordTokenUsage
}) {
  async function extractUsCompanyDiscoveryEvent(event = {}, context = {}) {
    const config = getModelConfig();
    const apiKey = config.apiKey || readRuntimeEnv("DEEPSEEK_API_KEY") || "";
    if ((!apiKey && config.requiresApiKey !== false) || !event.eventKey) {
      throw new Error("US 雷达事件抽取模型未配置或事件标识为空");
    }
    const messages = buildDiscoveryEventExtractionMessages(event);
    const auditMeta = { eventKey: event.eventKey, sourceUrl: event.sourceUrl || "" };
    const result = await executeCompanyModelRequest({
      config,
      apiKey,
      label: "US 雷达事件抽取",
      operation: "us_company_discovery_event_extract",
      messages,
      temperature: 0,
      responseFormat: { type: "json_object" },
      timeoutMs: Number(readRuntimeEnv("DEEPSEEK_US_RADAR_EVENT_TIMEOUT_MS") || 90000),
      context,
      signalWithTimeout,
      appendAuditEvent,
      fetchImpl,
      modelRequestUrl,
      recordUsage,
      readRuntimeEnv,
      auditMeta,
      usage: { type: "US 雷达", meta: { eventKey: event.eventKey } },
      httpErrorLabel: "DeepSeek US radar event extraction",
      parseResponse: (payload) => normalizeDiscoveryEventExtraction(
        parseJsonObject(payload.choices?.[0]?.message?.content || "{}"),
        event
      )
    }, "us-radar:discovery-event-extraction");
    return result.value;
  }

  return { extractUsCompanyDiscoveryEvent };
}

module.exports = { createUsRadarDiscoveryEventExtractorService };
