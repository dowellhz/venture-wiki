"use strict";

function createPostgresFinancingRadarMetaStore({ query } = {}) {
  async function readMeta() {
    if (typeof query !== "function") throw new Error("query is required to read financing radar metadata");
    const result = await query(`
      SELECT data
      FROM wiki_financing_radar_state
      WHERE state_key = 'default'
      LIMIT 1
    `);
    const value = result?.rows?.[0]?.data;
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  }

  async function readMetaWithClient(client, { lock = false } = {}) {
    const result = await client.query(`
      SELECT data
      FROM wiki_financing_radar_state
      WHERE state_key = 'default'
      LIMIT 1
      ${lock ? "FOR UPDATE" : ""}
    `);
    const value = result?.rows?.[0]?.data;
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  }

  async function writeMetaWithClient(client, meta = {}) {
    const value = meta && typeof meta === "object" && !Array.isArray(meta) ? meta : {};
    await client.query(`
      INSERT INTO wiki_financing_radar_state (state_key, data, updated_at)
      VALUES ('default', $1::jsonb, now())
      ON CONFLICT (state_key) DO UPDATE SET
        data = EXCLUDED.data,
        updated_at = now()
    `, [JSON.stringify(value)]);
  }

  return { readMeta, readMetaWithClient, writeMetaWithClient };
}

module.exports = { createPostgresFinancingRadarMetaStore };
