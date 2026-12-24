"use strict";

function createReadOnlyQueryPort({ query } = {}) {
  if (typeof query !== "function") throw new Error("query is required");

  async function readQuery(statement, params = []) {
    const sql = String(statement || "").trim();
    if (!isSingleSelectStatement(sql)) {
      throw new Error("Audit Query Port only accepts one read-only SELECT statement");
    }
    return query(sql, params);
  }

  return Object.freeze({ query: readQuery });
}

function isSingleSelectStatement(statement) {
  const withoutTrailingSemicolon = String(statement || "").trim().replace(/;\s*$/, "");
  if (!/^SELECT\b/i.test(withoutTrailingSemicolon)) return false;
  if (withoutTrailingSemicolon.includes(";")) return false;
  return !/\b(?:INSERT|UPDATE|DELETE|MERGE|TRUNCATE|ALTER|CREATE|DROP|GRANT|REVOKE|COPY|CALL|DO)\b/i
    .test(withoutTrailingSemicolon);
}

module.exports = { createReadOnlyQueryPort, isSingleSelectStatement };
