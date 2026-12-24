function setIfPresent(target, key, value) {
  if (value === undefined || value === null) return;
  target[key] = String(value).trim();
}

function setIfNonEmpty(target, key, value) {
  if (value === undefined || value === null) return;
  const normalized = String(value).trim();
  if (!normalized) return;
  target[key] = normalized;
}

function minutesToMs(value, fallbackMinutes) {
  return String(positiveInt(value, fallbackMinutes) * 60 * 1000);
}

function hoursToMs(value, fallbackHours) {
  return String(positiveInt(value, fallbackHours) * 60 * 60 * 1000);
}

function clampInt(value, fallback, min, max) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return String(fallback);
  return String(Math.min(max, Math.max(min, parsed)));
}

function secondsToMs(value, fallbackSeconds) {
  return String(positiveInt(value, fallbackSeconds) * 1000);
}

function secondsToMsAllowZero(value, fallbackSeconds) {
  const parsed = Number(value);
  return String((Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallbackSeconds) * 1000);
}

function normalizeTimeOfDay(value) {
  const text = String(value || "").trim();
  return /^\d{2}:\d{2}$/.test(text) ? text : "";
}

function positiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function normalizeBoundedNumberList(value, fallback = [], min = 1, max = 31) {
  const raw = Array.isArray(value) ? value : String(value || "").split(/[,\s，、;；]+/);
  const numbers = raw
    .map((item) => Number(item))
    .filter((item) => Number.isInteger(item) && item >= min && item <= max);
  const unique = Array.from(new Set(numbers)).sort((a, b) => a - b);
  return unique.length ? unique : fallback;
}

function parseJsonArray(value) {
  try {
    const parsed = JSON.parse(String(value || "[]"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseDelimitedList(value) {
  return normalizeDelimitedList(value);
}

function normalizeDelimitedList(value) {
  const items = Array.isArray(value) ? value : String(value || "").split(/[\n,，、;；]+/);
  return Array.from(new Set(items.map((item) => String(item || "").trim()).filter(Boolean))).slice(0, 50);
}

function normalizeToggle(value, fallback = "") {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (["1", "true", "yes", "on", "启用"].includes(normalized)) return "1";
  if (["0", "false", "no", "off", "禁用"].includes(normalized)) return "0";
  return fallback;
}

function slugifyFeishuId(value) {
  const ascii = String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return ascii || `feishu-${Date.now().toString(36)}`;
}

module.exports = {
  clampInt,
  hoursToMs,
  minutesToMs,
  normalizeBoundedNumberList,
  normalizeDelimitedList,
  normalizeTimeOfDay,
  normalizeToggle,
  parseDelimitedList,
  parseJsonArray,
  positiveInt,
  secondsToMs,
  secondsToMsAllowZero,
  setIfNonEmpty,
  setIfPresent,
  slugifyFeishuId
};
