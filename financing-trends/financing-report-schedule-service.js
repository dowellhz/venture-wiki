"use strict";

const { buildWeeklyFinancingEntryTitle } = require("../weekly-financing/weekly-financing-digest-signals.js");
const {
  buildMonthlyFinancingTrendTitle,
  listScheduledMonthlyFinancingVariants
} = require("./monthly-financing-trend-variant-registry.js");

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function normalizeFinancingReportWorkerConfig(raw = {}) {
  return {
    enabled: normalizeToggle(raw.enabled, "0"),
    pollMinutes: String(positiveInt(raw.pollMinutes, 30)),
    runOnStart: normalizeToggle(raw.runOnStart, "0"),
    weeklyEnabled: normalizeToggle(raw.weeklyEnabled, "1"),
    weeklyRunDay: String(clampInt(raw.weeklyRunDay, 1, 0, 6)),
    weeklyRunAt: normalizeTimeOfDay(raw.weeklyRunAt) || "09:00",
    weeklyLookbackDays: String(positiveInt(raw.weeklyLookbackDays, 7)),
    monthlyEnabled: normalizeToggle(raw.monthlyEnabled, "1"),
    monthlyRunDays: normalizeNumberList(raw.monthlyRunDays, [1], 1, 31).filter((day) => day === 1).join(",") || "1",
    monthlyRunAt: normalizeTimeOfDay(raw.monthlyRunAt) || "09:30",
    monthlyLookbackDays: String(positiveInt(raw.monthlyLookbackDays, 31)),
    semiannualEnabled: normalizeToggle(raw.semiannualEnabled, "1"),
    semiannualRunMonths: normalizeNumberList(raw.semiannualRunMonths, [1, 7], 1, 12).join(","),
    semiannualRunDay: String(clampInt(raw.semiannualRunDay, 1, 1, 31)),
    semiannualRunAt: normalizeTimeOfDay(raw.semiannualRunAt) || "10:00",
    semiannualLookbackDays: String(positiveInt(raw.semiannualLookbackDays, 365))
  };
}

function collectDueFinancingReportJobs(config = {}, state = {}, now = new Date()) {
  const normalized = normalizeFinancingReportWorkerConfig(config);
  if (normalized.enabled !== "1") return [];
  const date = coerceDate(now);
  const jobs = [];
  const weekly = buildWeeklyJob(normalized, state, date);
  if (weekly) jobs.push(weekly);
  jobs.push(...buildMonthlyJobs(normalized, state, date));
  const semiannual = buildSemiannualJob(normalized, state, date);
  if (semiannual) jobs.push(semiannual);
  return jobs;
}

function buildWeeklyJob(config, state, date) {
  if (config.weeklyEnabled !== "1") return null;
  if (shanghaiDateParts(date).weekday !== Number(config.weeklyRunDay)) return null;
  if (!isPastRunAt(date, config.weeklyRunAt)) return null;
  const key = `weekly:${dateKey(date)}`;
  if (isCompletedRun(state, key)) return null;
  const window = previousMondaySundayWindow(date);
  return buildJob({
    kind: "weekly",
    key,
    title: buildWeeklyFinancingEntryTitle("weekly", window),
    window
  });
}

function buildMonthlyJobs(config, state, date) {
  if (config.monthlyEnabled !== "1") return [];
  const runDays = normalizeNumberList(config.monthlyRunDays, [1], 1, 31).filter((day) => day === 1);
  if (!runDays.includes(shanghaiDateParts(date).day)) return [];
  if (!isPastRunAt(date, config.monthlyRunAt)) return [];
  const runDate = dateKey(date);
  const legacyKey = `monthly:${runDate}`;
  const window = previousCalendarMonthWindow(date);
  return listScheduledMonthlyFinancingVariants().flatMap((variant) => {
    const key = `monthly:${variant}:${runDate}`;
    if (isCompletedRun(state, key) || (variant === "cn" && isCompletedRun(state, legacyKey))) return [];
    return [buildJob({
      kind: "monthly",
      key,
      title: buildMonthlyFinancingTrendTitle(variant, window),
      variant,
      window
    })];
  });
}

function buildSemiannualJob(config, state, date) {
  if (config.semiannualEnabled !== "1") return null;
  const dateParts = shanghaiDateParts(date);
  const months = normalizeNumberList(config.semiannualRunMonths, [1, 7], 1, 12);
  if (!months.includes(dateParts.month)) return null;
  if (dateParts.day !== Number(config.semiannualRunDay)) return null;
  if (!isPastRunAt(date, config.semiannualRunAt)) return null;
  const key = `semiannual:${dateKey(date)}`;
  if (isCompletedRun(state, key)) return null;
  const window = dateWindow(date, Number(config.semiannualLookbackDays));
  return buildJob({
    kind: "semiannual",
    key,
    title: `中国投融资年度趋势观察（${window.from} 至 ${window.to}）`,
    window
  });
}

function buildJob({ kind, key, title, variant = "", window }) {
  return {
    kind,
    key,
    title,
    ...(variant ? { variant } : {}),
    from: window.from,
    to: window.to
  };
}

function isCompletedRun(state, key) {
  return ["queued", "running", "completed", "cancelled", "retry_exhausted"].includes(
    String(state.lastRuns?.[key]?.status || "")
  );
}

function dateWindow(toDate, lookbackDays) {
  const days = Math.max(1, Number(lookbackDays) || 1);
  const toOrdinal = shanghaiDateOrdinal(toDate);
  return {
    from: dateKeyFromOrdinal(toOrdinal - (days - 1) * DAY_MS),
    to: dateKeyFromOrdinal(toOrdinal)
  };
}

function previousMondaySundayWindow(runDate) {
  const parts = shanghaiDateParts(runDate);
  const weekday = parts.weekday || 7;
  const currentMondayOrdinal = shanghaiDateOrdinal(runDate) - (weekday - 1) * DAY_MS;
  return {
    from: dateKeyFromOrdinal(currentMondayOrdinal - 7 * DAY_MS),
    to: dateKeyFromOrdinal(currentMondayOrdinal - DAY_MS)
  };
}

function previousCalendarMonthWindow(runDate) {
  const parts = shanghaiDateParts(runDate);
  const firstOfCurrentMonth = Date.UTC(parts.year, parts.month - 1, 1);
  const lastOfPreviousMonth = new Date(firstOfCurrentMonth - DAY_MS);
  return {
    from: formatDateKey(lastOfPreviousMonth.getUTCFullYear(), lastOfPreviousMonth.getUTCMonth() + 1, 1),
    to: formatDateKey(
      lastOfPreviousMonth.getUTCFullYear(),
      lastOfPreviousMonth.getUTCMonth() + 1,
      lastOfPreviousMonth.getUTCDate()
    )
  };
}

function isPastRunAt(now, runAt) {
  const [hours, minutes] = String(runAt || "").split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return false;
  const parts = shanghaiDateParts(now);
  const currentMinutes = parts.hours * 60 + parts.minutes;
  return currentMinutes >= hours * 60 + minutes;
}

function dateKey(date) {
  const parts = shanghaiDateParts(date);
  return formatDateKey(parts.year, parts.month, parts.day);
}

function shanghaiDateParts(date) {
  const shifted = new Date(coerceDate(date).getTime() + SHANGHAI_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
    hours: shifted.getUTCHours(),
    minutes: shifted.getUTCMinutes()
  };
}

function shanghaiDateOrdinal(date) {
  const parts = shanghaiDateParts(date);
  return Date.UTC(parts.year, parts.month - 1, parts.day);
}

function dateKeyFromOrdinal(ordinal) {
  const date = new Date(ordinal);
  return formatDateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function formatDateKey(year, month, day) {
  return [year, String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
}

function coerceDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : new Date();
}

function normalizeNumberList(value, fallback = [], min = 1, max = 31) {
  const raw = Array.isArray(value) ? value : String(value || "").split(/[,\s，、;；]+/);
  const numbers = raw
    .map((item) => Number(item))
    .filter((item) => Number.isInteger(item) && item >= min && item <= max);
  const unique = Array.from(new Set(numbers)).sort((a, b) => a - b);
  return unique.length ? unique : fallback;
}

function normalizeTimeOfDay(value) {
  const text = String(value || "").trim();
  if (!/^\d{1,2}:\d{2}$/.test(text)) return "";
  const [hours, minutes] = text.split(":").map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return "";
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function positiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function clampInt(value, fallback, min, max) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function normalizeToggle(value, fallback = "0") {
  if (value === true || value === "true" || value === "1" || value === 1) return "1";
  if (value === false || value === "false" || value === "0" || value === 0) return "0";
  return fallback;
}

module.exports = {
  collectDueFinancingReportJobs,
  dateWindow,
  normalizeFinancingReportWorkerConfig,
  normalizeNumberList,
  normalizeTimeOfDay,
  previousCalendarMonthWindow,
  previousMondaySundayWindow
};
