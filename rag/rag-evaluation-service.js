const { execFile } = require("node:child_process");
const path = require("node:path");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);

function createRagEvaluationService({
  readRuntimeEnv = () => "",
  appendAuditEvent = async () => {},
  python = readRuntimeEnv("RAG_EVAL_PYTHON") || readRuntimeEnv("PYTHON_BIN") || path.join(__dirname, "..", ".venv/bin/python"),
  runner = readRuntimeEnv("RAG_EVAL_RUNNER") || path.join(__dirname, "..", "scripts/ragas-evaluate.py"),
  enabled = readRuntimeEnv("RAG_EVAL_ENABLED") === "1" || readRuntimeEnv("RAGAS_ENABLED") === "1"
} = {}) {
  let disabledReason = "";

  async function evaluateQa({ question, answer, contexts, citations }, options = {}) {
    if (!enabled || disabledReason || !question || !answer) return null;
    try {
      const { stdout } = await execFileAsync(python, [runner], {
        input: JSON.stringify({ question, answer, contexts, citations }),
        timeout: Number(readRuntimeEnv("RAG_EVAL_TIMEOUT_MS") || 45000),
        maxBuffer: 20 * 1024 * 1024,
        signal: options.signal
      });
      const payload = JSON.parse(String(stdout || "{}"));
      await appendAuditEvent("rag.eval", {
        actor: "Ragas",
        question,
        scores: payload.scores || {}
      });
      return payload;
    } catch (error) {
      disabledReason = error.message || "rag evaluation unavailable";
      await appendAuditEvent("rag.eval.disabled", {
        actor: "Ragas",
        reason: disabledReason
      });
      return null;
    }
  }

  return {
    evaluateQa,
    isEnabled: () => Boolean(enabled && !disabledReason),
    disabledReason: () => disabledReason
  };
}

module.exports = { createRagEvaluationService };
