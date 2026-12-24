"use strict";

const { Result } = require("../../shared/result.js");
const { BasePostgresStore } = require("./base-postgres-template.js");
const { LEGACY_STATE_KEYS, LEGACY_MIGRATION_KEY, LEGACY_SNAPSHOT_KEY } = require("./radar/postgres-radar-legacy-migration-store.js");

function createPostgresAppStateStore({
  query,
  stableHash
} = {}) {
  const baseStore = new BasePostgresStore({
    query,
    tableName: "wiki_app_state",
    idColumn: "key",
    dataColumn: "value",
    contentHashColumn: "content_hash",
    updatedAtColumn: "updated_at",
    stableHash
  });

  async function readAppStateValue(key, fallback = null) {
    return baseStore.readJsonById(key, fallback);
  }

  async function readAppStateValues(keys = []) {
    const safeKeys = Array.from(new Set((keys || []).map((key) => String(key || "").trim()).filter(Boolean)));
    if (!safeKeys.length) return {};
    const result = await query("SELECT key, value FROM wiki_app_state WHERE key = ANY($1::text[])", [safeKeys]);
    return Object.fromEntries((result?.rows || []).map((row) => [row.key, row.value]));
  }

  async function writeAppStateValue(key, value) {
    const safeKey = String(key || "").trim();
    if (!safeKey) return Result.fail("key required");
    if ([...LEGACY_STATE_KEYS, LEGACY_MIGRATION_KEY, LEGACY_SNAPSHOT_KEY].includes(safeKey)) {
      return Result.fail("雷达状态及迁移记录必须通过专用事务接口写入", {
        code: "RADAR_APP_STATE_WRITE_FORBIDDEN", key: safeKey
      });
    }
    await baseStore.writeJsonById(safeKey, value);
    return { ok: true, key: safeKey };
  }

  return {
    readAppStateValue,
    readAppStateValues,
    writeAppStateValue
  };
}

module.exports = {
  createPostgresAppStateStore
};
