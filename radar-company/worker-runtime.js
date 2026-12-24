"use strict";

const { readFile } = require("node:fs/promises");

async function readEnvFile(filePath) {
  const map = new Map();
  try {
    const content = await readFile(filePath, "utf-8");
    content.split(/\r?\n/).forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) return;
      const [key, ...valueParts] = trimmed.split("=");
      map.set(key.trim(), parseEnvValue(valueParts.join("=").trim()));
    });
  } catch {}
  return map;
}

function parseEnvValue(value) {
  const raw = String(value || "").trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw.slice(1, -1);
    }
  }
  return raw;
}

function readPositiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function readPositiveNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function readNonNegativeInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

function normalizeTimeOfDay(value) {
  const text = String(value || "").trim();
  return /^\d{2}:\d{2}$/.test(text) ? text : "";
}

function isRunAtDue(nowMs, runAt) {
  const now = new Date(nowMs);
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const [hours, minutes] = String(runAt || "").split(":").map(Number);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return false;
  const targetMinutes = hours * 60 + minutes;
  return Math.abs(currentMinutes - targetMinutes) <= 1;
}

function currentDateKey(now = new Date()) {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

function resolveLatestFinancingRadarRunMs(financingRadar = {}) {
  const runs = [
    financingRadar?.latestRun,
    ...(Array.isArray(financingRadar?.runs) ? financingRadar.runs : [])
  ].filter(Boolean);
  let latestMs = 0;
  for (const run of runs) {
    const runMs = Date.parse(run.finishedAt || run.at || run.startedAt || "");
    if (Number.isFinite(runMs) && runMs > latestMs) latestMs = runMs;
  }
  return latestMs;
}

module.exports = {
  currentDateKey,
  isRunAtDue,
  normalizeTimeOfDay,
  readEnvFile,
  readNonNegativeInt,
  readPositiveInt,
  readPositiveNumber,
  resolveLatestFinancingRadarRunMs
};
