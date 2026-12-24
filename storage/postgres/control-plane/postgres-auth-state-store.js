"use strict";

const { Result } = require("../../../shared/result.js");
const { AUTH_STATE_STORE_CONTRACT } = require("../../../auth/auth-state-store-contract.js");

const STATE_KEY = "default";

function createPostgresAuthStateStore({ query } = {}) {
  async function readAuthState() {
    const result = await query(`
      SELECT users, auth_sessions, revision, updated_at
      FROM wiki_auth_state
      WHERE state_key = $1
      LIMIT 1
    `, [STATE_KEY]);
    return mapAuthStateRow(result?.rows?.[0]);
  }

  async function writeAuthState(state = {}, { expectedRevision = 0 } = {}) {
    const revision = Math.max(0, Number(expectedRevision) || 0);
    const users = Array.isArray(state.users) ? state.users : [];
    const authSessions = Array.isArray(state.authSessions) ? state.authSessions : [];
    const result = await query(`
      WITH updated AS (
        UPDATE wiki_auth_state
        SET users = $2::jsonb,
            auth_sessions = $3::jsonb,
            revision = revision + 1,
            updated_at = now()
        WHERE state_key = $1
          AND revision = $4
        RETURNING users, auth_sessions, revision, updated_at
      ), inserted AS (
        INSERT INTO wiki_auth_state (
          state_key, users, auth_sessions, revision, updated_at
        )
        SELECT $1, $2::jsonb, $3::jsonb, 1, now()
        WHERE $4 = 0
          AND NOT EXISTS (
            SELECT 1 FROM wiki_auth_state WHERE state_key = $1
          )
        ON CONFLICT (state_key) DO NOTHING
        RETURNING users, auth_sessions, revision, updated_at
      )
      SELECT users, auth_sessions, revision, updated_at FROM updated
      UNION ALL
      SELECT users, auth_sessions, revision, updated_at FROM inserted
      LIMIT 1
    `, [STATE_KEY, JSON.stringify(users), JSON.stringify(authSessions), revision]);
    const row = result?.rows?.[0];
    if (!row) {
      return Result.fail("auth state changed concurrently", {
        code: "auth_revision_conflict"
      });
    }
    return Result.ok(mapAuthStateRow(row));
  }

  return AUTH_STATE_STORE_CONTRACT.bind({ readAuthState, writeAuthState }, "Postgres");
}

function mapAuthStateRow(row) {
  if (!row) return null;
  return {
    users: Array.isArray(row.users) ? row.users : [],
    authSessions: Array.isArray(row.auth_sessions) ? row.auth_sessions : [],
    revision: Math.max(0, Number(row.revision) || 0),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : ""
  };
}

module.exports = { createPostgresAuthStateStore };
