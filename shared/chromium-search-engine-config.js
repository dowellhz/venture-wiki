"use strict";

const CHROMIUM_SEARCH_ENGINES = Object.freeze(["bing", "brave", "startpage"]);

function normalizeChromiumSearchEngines(value, fallback = "bing,brave") {
  const allowed = new Set(CHROMIUM_SEARCH_ENGINES);
  const normalized = Array.from(new Set(String(value || "").split(",").map((item) => item.trim().toLowerCase()).filter((item) => allowed.has(item))));
  if (normalized.length) return normalized.join(",");
  if (!fallback) return "";
  return normalizeChromiumSearchEngines(fallback, "");
}

function normalizeChromiumSearchEngineConfig(value = {}) {
  const source = parseEngineConfig(value);
  return Object.fromEntries(CHROMIUM_SEARCH_ENGINES.map((name) => {
    const config = source[name];
    if (!config || typeof config !== "object") return [name, {}];
    return [name, {
      ...(typeof config.enabled === "boolean" ? { enabled: config.enabled } : {}),
      ...(typeof config.defaultEnabled === "boolean" ? { defaultEnabled: config.defaultEnabled } : {}),
      ...(positiveNumber(config.weight) ? { weight: positiveNumber(config.weight) } : {}),
      ...(boundedInt(config.timeoutMs, 1000, 60000) ? { timeoutMs: boundedInt(config.timeoutMs, 1000, 60000) } : {}),
      ...(boundedInt(config.maxConcurrency, 1, 20) ? { maxConcurrency: boundedInt(config.maxConcurrency, 1, 20) } : {}),
      ...(boundedInt(config.minimumIntervalMs, 0, 60000, true) !== null ? { minimumIntervalMs: boundedInt(config.minimumIntervalMs, 0, 60000, true) } : {})
    }];
  }).filter(([, config]) => Object.keys(config).length));
}

function parseEngineConfig(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value || "{}"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function positiveNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function boundedInt(value, min, max, allowZero = false) {
  if (value === "" || value === undefined || value === null) return allowZero ? null : 0;
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : (allowZero ? null : 0);
}

module.exports = { CHROMIUM_SEARCH_ENGINES, normalizeChromiumSearchEngineConfig, normalizeChromiumSearchEngines, parseEngineConfig };
