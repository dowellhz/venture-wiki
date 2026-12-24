"use strict";

const { createHash } = require("node:crypto");
const BUCKETS = [1, 5, 10, 50, 100, 500, 1000, 5000, 30000, Infinity];

function createPostgresPoolObservability({ now = () => performance.now(), role = "wiki", maxTemplates = 128 } = {}) {
  const acquisition = histogram();
  const queries = histogram();
  const errors = {};
  const templates = Object.create(null);
  let templateCount = 0;

  async function connect(pool) {
    const started = now();
    try {
      return await pool.connect();
    } catch (error) {
      const category = countError(error, "acquire");
      if (Object.isExtensible(error) && !("postgresFailure" in error)) {
        Object.defineProperty(error, "postgresFailure", { value: category });
      }
      throw error;
    } finally { record(acquisition, now() - started); }
  }

  async function query(client, sql, params) {
    const text = typeof sql === "string" ? sql : sql?.text || "";
    const fingerprint = createHash("sha256").update(text).digest("hex").slice(0, 16);
    const key = templates[fingerprint] || templateCount < maxTemplates ? fingerprint : "other";
    if (!templates[key]) { templates[key] = histogram(); templateCount += 1; }
    const started = now();
    try {
      return await client.query(sql, params);
    } catch (error) {
      countError(error, "query");
      throw error;
    } finally {
      const elapsed = now() - started;
      record(queries, elapsed);
      record(templates[key], elapsed);
    }
  }

  function instrumentClient(client) {
    return new Proxy(client, { get(target, property) {
      if (property === "query") return (sql, params) => query(target, sql, params);
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    } });
  }

  function countError(error, phase) {
    const category = classifyPostgresFailure(error, phase);
    errors[category] = (errors[category] || 0) + 1;
    return category;
  }

  function snapshot(pool) {
    return { role, pool: { total: pool?.totalCount || 0, idle: pool?.idleCount || 0, waiting: pool?.waitingCount || 0,
      max: pool?.options?.max || 0 }, acquisition: summarize(acquisition), queries: summarize(queries),
      errors: { ...errors }, templates: Object.fromEntries(Object.entries(templates).map(([key, value]) => [key, summarize(value)])) };
  }
  return { connect, query, instrumentClient, snapshot };
}

function classifyPostgresFailure(error, phase) {
  if (["57P01", "57P02", "57P03", "ECONNREFUSED", "ECONNRESET", "08006"].includes(error?.code)) return "database_unavailable";
  if (error?.code === "55P03") return "lock_unavailable";
  if (error?.code === "40P01") return "deadlock";
  if (error?.code === "57014") return "query_cancelled_or_timeout";
  if (phase === "acquire" && /timeout|timed out/iu.test(String(error?.message || ""))) return "acquire_timeout";
  return phase === "acquire" ? "acquire_error" : "query_error";
}

function histogram() { return { count: 0, sumMs: 0, maxMs: 0, buckets: BUCKETS.map(() => 0) }; }
function record(metric, elapsed) {
  const duration = Math.max(0, elapsed);
  metric.count += 1;
  metric.sumMs += duration;
  metric.maxMs = Math.max(metric.maxMs, duration);
  metric.buckets[BUCKETS.findIndex((bound) => duration <= bound)] += 1;
}
function summarize(metric) {
  const percentile = (fraction) => {
    if (!metric.count) return 0;
    let accumulated = 0;
    for (let index = 0; index < BUCKETS.length; index += 1) {
      accumulated += metric.buckets[index];
      if (accumulated >= Math.ceil(metric.count * fraction)) return Number.isFinite(BUCKETS[index]) ? BUCKETS[index] : metric.maxMs;
    }
    return metric.maxMs;
  };
  return { count: metric.count, meanMs: metric.count ? metric.sumMs / metric.count : 0,
    maxMs: metric.maxMs, p50UpperBoundMs: percentile(0.5), p95UpperBoundMs: percentile(0.95) };
}

module.exports = { createPostgresPoolObservability, classifyPostgresFailure };
