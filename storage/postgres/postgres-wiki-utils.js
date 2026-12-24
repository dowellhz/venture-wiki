"use strict";

const { createHash } = require("node:crypto");

async function upsertPipelineItemWithClient(client, item = {}) {
  if (!item?.id) return;
  await client.query(`
    INSERT INTO wiki_pipeline_items (id, title, status, created_at, content_hash, data)
    VALUES ($1, $2, $3, $4, $5, $6::jsonb)
    ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      status = EXCLUDED.status,
      created_at = EXCLUDED.created_at,
      content_hash = EXCLUDED.content_hash,
      data = EXCLUDED.data,
      synced_at = now()
  `, [
    String(item.id),
    item.title || "",
    item.status || "",
    dateOrNull(item.createdAt || item.at),
    stableHash(item),
    JSON.stringify(item || {})
  ]);
}

async function writeAppStateValueWithClient(client, key, value) {
  const safeKey = String(key || "").trim();
  if (!safeKey) return;
  await client.query(`
    INSERT INTO wiki_app_state (key, value, content_hash, updated_at)
    VALUES ($1, $2::jsonb, $3, now())
    ON CONFLICT (key) DO UPDATE SET
      value = EXCLUDED.value,
      content_hash = EXCLUDED.content_hash,
      updated_at = now()
  `, [safeKey, JSON.stringify(value), stableHash(value)]);
}

function stableHash(value) {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function dateOrNull(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

module.exports = {
  dateOrNull,
  stableHash,
  upsertPipelineItemWithClient,
  writeAppStateValueWithClient
};
