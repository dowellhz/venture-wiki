"use strict";

const { createHash } = require("node:crypto");

function vectorRevisionScopes({ companyName = "", sourceIds = [] } = {}) {
  const sources = [...new Set((sourceIds || []).map(id => String(id || "").trim()).filter(Boolean))].sort();
  const scopes = sources.length
    ? sources.map(id => companyName ? ["company-source", companyName, id] : ["source", id])
    : [companyName ? ["company", companyName] : ["global"]];
  return [["epoch"], ...scopes];
}

async function readVectorIndexRevision(pool, options = {}) {
  options.signal?.throwIfAborted();
  const scopes = vectorRevisionScopes(options);
  const { rows } = await pool.query(`
    SELECT requested.scope, COALESCE(current.revision, 0)::text AS revision
    FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY requested(scope, position)
    LEFT JOIN wiki_vector_index_revisions current ON current.scope = requested.scope
    ORDER BY requested.position
  `, [JSON.stringify(scopes)]);
  options.signal?.throwIfAborted();
  if (rows.length !== scopes.length || rows.some((row, index) => (
    JSON.stringify(row.scope) !== JSON.stringify(scopes[index]) || !/^\d+$/.test(row.revision)
  ))) throw new Error("Vector index revision read was incomplete");
  return createHash("sha256").update(JSON.stringify(["vector-index-v1", rows])).digest("hex");
}

module.exports = { vectorRevisionScopes, readVectorIndexRevision };
