const { createAuditRecorder } = require("../shared/service-decorators.js");
const { execFile } = require("node:child_process");
const path = require("node:path");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);

const DEFAULT_LABELS = [
  "company",
  "person",
  "founder",
  "executive",
  "investor",
  "product",
  "customer",
  "money",
  "date",
  "location",
  "industry",
  "financing round"
];

function createEntityExtractionService({
  readRuntimeEnv = () => "",
  appendAuditEvent = async () => {},
  python = readRuntimeEnv("ENTITY_EXTRACTION_PYTHON") || readRuntimeEnv("PYTHON_BIN") || path.join(__dirname, "..", ".venv/bin/python"),
  runner = readRuntimeEnv("ENTITY_EXTRACTION_RUNNER") || path.join(__dirname, "..", "scripts/gliner-extract.py"),
  model = readRuntimeEnv("GLINER_MODEL") || "urchade/gliner_small-v2.1",
  enabled = readRuntimeEnv("ENTITY_EXTRACTION_ENABLED") === "1" || readRuntimeEnv("GLINER_ENABLED") === "1",
  labels = DEFAULT_LABELS
} = {}) {
  let disabledReason = "";
  const audit = createAuditRecorder(appendAuditEvent);

  async function extractEntities(text, options = {}) {
    const value = String(text || "").trim();
    if (!enabled || disabledReason || !value) return [];
    try {
      const { stdout } = await execFileAsync(python, [runner, "--model", model], {
        input: JSON.stringify({
          text: value.slice(0, Number(readRuntimeEnv("ENTITY_EXTRACTION_MAX_CHARS") || 12000)),
          labels: options.labels || labels,
          threshold: Number(readRuntimeEnv("ENTITY_EXTRACTION_THRESHOLD") || 0.45)
        }),
        timeout: Number(readRuntimeEnv("ENTITY_EXTRACTION_TIMEOUT_MS") || 30000),
        maxBuffer: 20 * 1024 * 1024,
        signal: options.signal
      });
      const payload = JSON.parse(String(stdout || "{}"));
      return normalizeEntities(payload.entities || []);
    } catch (error) {
      disabledReason = error.message || "entity extraction unavailable";
      await audit.record("entity.extraction.disabled", {
        actor: "GLiNER",
        model,
        reason: disabledReason
      });
      return [];
    }
  }

  return {
    extractEntities,
    isEnabled: () => Boolean(enabled && !disabledReason),
    disabledReason: () => disabledReason
  };
}

function normalizeEntities(entities) {
  const seen = new Set();
  return (Array.isArray(entities) ? entities : [])
    .map((item) => ({
      text: String(item.text || "").trim(),
      label: String(item.label || "").trim(),
      score: Number(item.score || 0)
    }))
    .filter((item) => item.text && item.label)
    .filter((item) => {
      const key = `${item.label}:${item.text}`.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 80);
}

module.exports = { createEntityExtractionService, normalizeEntities, DEFAULT_LABELS };
