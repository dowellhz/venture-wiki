"use strict";

const { Result } = require("../../../shared/result.js");

function createPostgresCapabilityReadinessService({ query } = {}) {
  if (typeof query !== "function") {
    throw new TypeError("Postgres capability readiness service requires query");
  }

  async function check({ requireVectorInstalled = true } = {}) {
    try {
      const result = await query(`
        SELECT
          current_setting('server_version') AS server_version,
          current_setting('server_version_num') AS server_version_num,
          EXISTS (
            SELECT 1 FROM pg_available_extensions WHERE name = 'vector'
          ) AS vector_available,
          EXISTS (
            SELECT 1 FROM pg_extension WHERE extname = 'vector'
          ) AS vector_installed
      `);
      const row = result?.rows?.[0] || {};
      const capabilities = {
        serverVersion: String(row.server_version || ""),
        serverVersionNum: String(row.server_version_num || ""),
        vectorAvailable: row.vector_available === true,
        vectorInstalled: row.vector_installed === true
      };
      if (!capabilities.vectorAvailable) {
        return Result.fail(
          "pgvector is unavailable for the connected PostgreSQL server; install the matching server-major extension package",
          capabilities
        );
      }
      if (requireVectorInstalled && !capabilities.vectorInstalled) {
        return Result.fail(
          "pgvector is available but the vector extension is not installed in this database",
          capabilities
        );
      }
      return Result.ok(capabilities);
    } catch (error) {
      return Result.fail(error);
    }
  }

  return { check };
}

module.exports = { createPostgresCapabilityReadinessService };
