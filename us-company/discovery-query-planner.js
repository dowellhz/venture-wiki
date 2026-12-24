"use strict";

const DEFAULT_FAMILIES = ["generic", "source", "sector", "round"];
const ZERO_RESULT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
const LOW_YIELD_COOLDOWN_MS = 3 * 24 * 60 * 60 * 1000;
const MIN_ZERO_RESULT_RUNS = 12;
const MIN_LOW_YIELD_RUNS = 20;
const MIN_LOW_YIELD_OUTCOMES = 8;

function planDiscoveryQueries(queries = [], ledger = [], {
  limit = 12,
  nowMs = Date.now(),
  families = DEFAULT_FAMILIES
} = {}) {
  const ledgerByKey = new Map(ledger.map((item) => [String(item.queryKey || item.key || ""), item]));
  const ranked = queries.map((query, index) => ({
    query,
    index,
    record: ledgerByKey.get(query.key),
    score: queryPriority(query, ledgerByKey.get(query.key), nowMs)
  })).sort(compareRankedQueries);
  const eligible = ranked.filter((item) => !isQueryCoolingDown(item.record, nowMs));
  const selected = [];
  const selectedKeys = new Set();
  for (const family of families) {
    const match = eligible.find((item) => item.query.family === family && !selectedKeys.has(item.query.key));
    if (match) addSelected(match.query);
  }
  for (const item of eligible) {
    if (selected.length >= Math.max(1, Number(limit) || 1)) break;
    addSelected(item.query);
  }
  return selected;

  function addSelected(query) {
    if (!query || selectedKeys.has(query.key) || selected.length >= Math.max(1, Number(limit) || 1)) return;
    selectedKeys.add(query.key);
    selected.push(query);
  }
}

function queryPriority(_query = {}, record = {}, nowMs = Date.now()) {
  const lastRunMs = Date.parse(record.lastRunAt || "");
  if (!Number.isFinite(lastRunMs)) return 1_000_000;
  const ageHours = Math.min(72, Math.max(0, nowMs - lastRunMs) / (60 * 60 * 1000));
  const runs = Math.max(0, Number(record.runCount || 0));
  const results = Math.max(0, Number(record.resultCount || 0));
  const newEvents = Math.max(0, Number(record.newEventCount || 0));
  const acceptedEvents = Math.max(0, Number(record.acceptedEventCount || 0));
  const rejectedEvents = Math.max(0, Number(record.rejectedEventCount || 0));
  const failures = Math.max(0, Number(record.consecutiveFailures || 0));
  const eventYield = results ? newEvents / results : 0;
  const runYield = runs ? newEvents / runs : 0;
  const outcomeSample = acceptedEvents + rejectedEvents;
  const acceptedYield = outcomeSample ? acceptedEvents / outcomeSample : 0;
  return ageHours * 25
    + eventYield * 600
    + runYield * 50
    + acceptedYield * 1_800
    - failures * 250;
}

function isQueryCoolingDown(record = {}, nowMs = Date.now()) {
  const lastRunMs = Date.parse(record?.lastRunAt || "");
  if (!Number.isFinite(lastRunMs)) return false;
  const cooldownMs = queryCooldownMs(record);
  return cooldownMs > 0 && nowMs - lastRunMs < cooldownMs;
}

function queryCooldownMs(record = {}) {
  const runs = Math.max(0, Number(record.runCount || 0));
  const results = Math.max(0, Number(record.resultCount || 0));
  const consecutiveZeroResults = Math.max(0, Number(record.consecutiveZeroResultRuns || 0));
  const newEvents = Math.max(0, Number(record.newEventCount || 0));
  const accepted = Math.max(0, Number(record.acceptedEventCount || 0));
  const rejected = Math.max(0, Number(record.rejectedEventCount || 0));
  if (consecutiveZeroResults >= 3) return ZERO_RESULT_COOLDOWN_MS;
  if (runs >= MIN_ZERO_RESULT_RUNS && results === 0) return ZERO_RESULT_COOLDOWN_MS;
  const outcomes = accepted + rejected;
  if (outcomes >= MIN_LOW_YIELD_OUTCOMES && accepted / outcomes < 0.03) return LOW_YIELD_COOLDOWN_MS;
  if (runs >= MIN_LOW_YIELD_RUNS
    && accepted === 0
    && (rejected >= 3 || newEvents <= Math.max(3, Math.floor(runs * 0.1)))) {
    return LOW_YIELD_COOLDOWN_MS;
  }
  return 0;
}

function compareRankedQueries(left, right) {
  if (left.score !== right.score) return right.score - left.score;
  return left.index - right.index;
}

module.exports = {
  DEFAULT_FAMILIES,
  LOW_YIELD_COOLDOWN_MS,
  ZERO_RESULT_COOLDOWN_MS,
  isQueryCoolingDown,
  planDiscoveryQueries,
  queryCooldownMs,
  queryPriority
};
