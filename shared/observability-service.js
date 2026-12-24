const { getRuntimeEnvValue } = require("./runtime-config.js");
const { appendFile, mkdir } = require("node:fs/promises");
const path = require("node:path");

function createObservabilityService({
  appendAuditEvent = async () => {},
  logFile = getRuntimeEnvValue("OBSERVABILITY_LOG_FILE") || path.join(__dirname, "..", "data/observability.jsonl"),
  enabled = getRuntimeEnvValue("OBSERVABILITY_ENABLED") !== "0"
} = {}) {
  async function recordQaTrace({ question, entryId = "", contexts = [], result = {}, evaluation = null }) {
    if (!enabled) return;
    const event = {
      type: "qa.trace",
      at: new Date().toISOString(),
      question,
      entryId,
      engine: result.engine || "",
      citationCount: Array.isArray(result.citations) ? result.citations.length : 0,
      contexts: contexts.map((item, index) => ({
        rank: index + 1,
        id: item.id || "",
        entryTitle: item.entryTitle || "",
        sourceId: item.sourceId || "",
        sourceTitle: item.sourceTitle || "",
        score: Number(item.rerankScore ?? item.score ?? 0)
      })),
      evaluation
    };
    try {
      await mkdir(path.dirname(logFile), { recursive: true });
      await appendFile(logFile, `${JSON.stringify(event)}\n`);
      await appendAuditEvent("observability.qa_trace", {
        actor: "Phoenix-compatible trace",
        question,
        contexts: event.contexts.length,
        evaluationScores: evaluation?.scores || {}
      });
    } catch (error) {
      await appendAuditEvent("observability.failure", {
        actor: "Observability",
        reason: error.message
      });
    }
  }

  return { recordQaTrace };
}

module.exports = { createObservabilityService };
