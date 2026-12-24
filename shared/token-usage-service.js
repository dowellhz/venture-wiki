const { getRuntimeEnvValue } = require("./runtime-config.js");
const {
  TOKEN_USAGE_DOMAINS,
  classifyTokenUsage,
  resolveUsageDomain
} = require("./token-usage-taxonomy.js");
function normalizeTokenUsage(raw = {}) {
  const inputTokens = readTokenCount(raw, ["prompt_tokens", "input_tokens", "inputTokens", "promptTokens"]);
  const outputTokens = readTokenCount(raw, ["completion_tokens", "output_tokens", "outputTokens", "completionTokens"]);
  const totalTokens = readTokenCount(raw, ["total_tokens", "totalTokens"]) || inputTokens + outputTokens;
  return { inputTokens, outputTokens, totalTokens };
}

const TOKEN_USAGE_TYPES = TOKEN_USAGE_DOMAINS;

async function recordTokenUsage(appendAuditEvent, {
  provider = "",
  model = "",
  domain = "",
  type = "",
  operation = "",
  usage = {},
  meta = {}
} = {}) {
  if (typeof appendAuditEvent !== "function") return null;
  const normalized = normalizeTokenUsage(usage);
  if (!normalized.totalTokens && !normalized.inputTokens && !normalized.outputTokens) return null;
  const classification = classifyTokenUsage({ domain, type, operation });
  return appendAuditEvent("model.token_usage", {
    actor: "Token统计",
    provider: String(provider || "").trim() || "model",
    model: String(model || "").trim() || "unknown",
    domain: classification.domain,
    type: classification.domain,
    operation: String(operation || type || "").trim(),
    ...normalized,
    meta: {
      ...meta,
      classificationVersion: 2,
      classificationSource: classification.source,
      ...(type && type !== classification.domain ? { legacyUsageType: String(type).trim() } : {})
    }
  });
}

async function recordConfiguredModelTokenUsage(appendAuditEvent, config = {}, {
  fallbackProvider = "deepseek",
  domain = "",
  type = "",
  operation = "",
  usage = {},
  meta = {}
} = {}) {
  return recordTokenUsage(appendAuditEvent, {
    provider: config.provider || config.providerId || fallbackProvider,
    model: config.model,
    domain,
    type,
    operation,
    usage,
    meta
  });
}

async function buildTokenUsageSummary(readAuditEvents, {
  days = 7,
  readPeriodTotals = null,
  readGrandTotals = null,
  readPeriodCoverage = null
} = {}) {
  const auditLimit = Number(getRuntimeEnvValue("TOKEN_USAGE_AUDIT_LIMIT") || 0);
  const [events, storedPeriodTotals, storedGrandTotals, storedCoverage] = await Promise.all([
    typeof readPeriodTotals === "function"
      ? Promise.resolve([])
      : readAuditEvents(Number.isFinite(auditLimit) ? auditLimit : 0),
    typeof readPeriodTotals === "function" ? readPeriodTotals() : null,
    typeof readGrandTotals === "function" ? readGrandTotals() : null,
    typeof readPeriodCoverage === "function" ? readPeriodCoverage() : null
  ]);
  const cutoff = new Date(Date.now() - Math.max(1, Number(days) || 7) * 86400000);
  const sourceEvents = Array.isArray(storedPeriodTotals)
    ? storedPeriodTotals.map((detail) => ({ type: "model.token_usage", at: detail.at, detail }))
    : events;
  const allUsageEvents = sourceEvents
    .filter((event) => event?.type === "model.token_usage")
    .filter((event) => {
      const at = new Date(event.at || 0);
      return Number.isFinite(at.getTime());
    });
  const usageEvents = allUsageEvents.filter((event) => new Date(event.at || 0) >= cutoff);
  const formatDay = createDayFormatter();
  const byDay = new Map();
  const byType = new Map(TOKEN_USAGE_TYPES.map((type) => [type, emptyUsage()]));
  const byTypeGrandTotal = new Map(TOKEN_USAGE_TYPES.map((type) => [type, emptyUsage()]));
  const grandTotalDetails = Array.isArray(storedGrandTotals)
    ? storedGrandTotals
    : allUsageEvents.map((event) => event.detail || {});
  for (const detail of grandTotalDetails) {
    addUsage(byTypeGrandTotal, resolveUsageType(detail), detail);
  }
  for (const event of usageEvents) {
    const detail = event.detail || {};
    const day = formatDay(event.at);
    const type = resolveUsageType(detail);
    addUsage(byDay, day, detail);
    addUsage(byType, type, detail);
  }
  const today = formatDay(new Date().toISOString());
  return {
    ok: true,
    days,
    today,
    coverage: normalizeCoverage(storedCoverage),
    total: summarizeUsage(usageEvents.map((event) => event.detail || {})),
    grandTotal: summarizeUsage(grandTotalDetails),
    todayTotal: { ...(byDay.get(today) || emptyUsage()) },
    byDay: Array.from(byDay.entries()).sort((a, b) => b[0].localeCompare(a[0])).map(([day, usage]) => ({ day, ...usage })),
    byType: TOKEN_USAGE_TYPES.map((type) => ({ type, ...(byType.get(type) || emptyUsage()) })),
    byTypeGrandTotal: TOKEN_USAGE_TYPES.map((type) => ({ type, ...(byTypeGrandTotal.get(type) || emptyUsage()) }))
  };
}

function normalizeCoverage(value) {
  if (!value || typeof value !== "object") return null;
  return {
    complete: value.complete === true,
    startsAt: validIso(value.startsAt),
    requestedFrom: validIso(value.requestedFrom)
  };
}

function validIso(value) {
  const date = new Date(value || 0);
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
}

function readTokenCount(raw = {}, keys = []) {
  for (const key of keys) {
    const value = Number(raw?.[key]);
    if (Number.isFinite(value) && value > 0) return Math.round(value);
  }
  return 0;
}

function normalizeUsageType(value, operation = "") {
  return classifyTokenUsage({ type: value, operation: operation || value }).domain;
}

function resolveUsageType(detail = {}) {
  return resolveUsageDomain(detail);
}

function summarizeUsage(items = []) {
  return items.reduce((sum, detail) => ({
    inputTokens: sum.inputTokens + Number(detail.inputTokens || 0),
    outputTokens: sum.outputTokens + Number(detail.outputTokens || 0),
    totalTokens: sum.totalTokens + Number(detail.totalTokens || 0),
    calls: sum.calls + normalizeUsageCalls(detail)
  }), emptyUsage());
}

function addUsage(map, key, detail = {}) {
  const current = map.get(key) || emptyUsage();
  current.inputTokens += Number(detail.inputTokens || 0);
  current.outputTokens += Number(detail.outputTokens || 0);
  current.totalTokens += Number(detail.totalTokens || 0);
  current.calls += normalizeUsageCalls(detail);
  map.set(key, current);
}

function normalizeUsageCalls(detail = {}) {
  const calls = Number(detail.calls);
  return Number.isFinite(calls) && calls > 0 ? calls : 1;
}

function emptyUsage() {
  return { inputTokens: 0, outputTokens: 0, totalTokens: 0, calls: 0 };
}

function createDayFormatter() {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: getRuntimeEnvValue("TOKEN_USAGE_TIME_ZONE") || "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  });
  return (value) => {
    const date = new Date(value || Date.now());
    if (!Number.isFinite(date.getTime())) return "";
    const parts = formatter.formatToParts(date);
    const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${byType.year}-${byType.month}-${byType.day}`;
  };
}

module.exports = {
  normalizeTokenUsage,
  recordTokenUsage,
  recordConfiguredModelTokenUsage,
  buildTokenUsageSummary,
  normalizeUsageType,
  resolveUsageType,
  TOKEN_USAGE_DOMAINS,
  TOKEN_USAGE_TYPES
};
