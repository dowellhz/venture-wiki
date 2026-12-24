"use strict";

const { withTransaction, rollback } = require("../../../shared/unit-of-work.js");

function createPostgresMcpAuthorizationStore({ query, withClient }) {
  async function get(kind, key) {
    const result = await query(`SELECT data FROM wiki_mcp_authorization
      WHERE kind = $1 AND key = $2 AND expires_at > now()`, [kind, key]);
    return result.rows[0]?.data || null;
  }
  async function put(record) {
    return withClient(client => withTransaction(client, async () => {
      await prune(client);
      await insert(client, record);
    }));
  }
  async function consume(kind, key, replacements = []) {
    return withClient(client => withTransaction(client, async () => {
      const result = await client.query(`DELETE FROM wiki_mcp_authorization
        WHERE kind = $1 AND key = $2 AND expires_at > now() RETURNING data`, [kind, key]);
      if (!result.rowCount) return rollback(null);
      for (const record of replacements) await insert(client, record);
      await prune(client);
      return result.rows[0].data;
    }));
  }
  async function remove(kind, key) {
    await query("DELETE FROM wiki_mcp_authorization WHERE kind = $1 AND key = $2", [kind, key]);
  }
  async function revokeUser(username) {
    await query("DELETE FROM wiki_mcp_authorization WHERE kind = 'grant' AND data->>'username' = $1", [username]);
  }
  return { get, put, consume, remove, revokeUser };
}

async function insert(client, { kind, key, data, expiresAt }) {
  await client.query(`INSERT INTO wiki_mcp_authorization(kind, key, data, expires_at)
    VALUES ($1, $2, $3::jsonb, $4)`, [kind, key, JSON.stringify(data), new Date(expiresAt).toISOString()]);
}

async function prune(client) {
  await client.query(`DELETE FROM wiki_mcp_authorization WHERE (kind, key) IN (
    SELECT kind, key FROM wiki_mcp_authorization WHERE expires_at <= now() LIMIT 1000
  )`);
}

module.exports = { createPostgresMcpAuthorizationStore };
