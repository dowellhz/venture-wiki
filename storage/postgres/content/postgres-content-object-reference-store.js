"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { collectObjectReferences } = require("../../../ops/state-storage-risk-service.js");

const SUPPORTED_TYPES = new Set(["json", "jsonb", "text", "character varying", "character"]);
const CONTENT_OBJECT_REFERENCE_LOCATIONS = Object.freeze([
  "wiki_entries.data.companyIntroRef",
  "wiki_drafts.data.companyIntroRef",
  "wiki_entry_versions.snapshot.companyIntroRef",
  "wiki_sources_core.data.parsedTextRef",
  "wiki_sources_core.data.extractedMarkdownRef",
  "wiki_sources_core.data.publicPages[].rawTextRef",
  "wiki_sources_core.data.publicPages[].rawMarkdownRef",
  "wiki_industry_reports.report_ref"
]);
const FINANCING_SOURCE_REFERENCE_LOCATIONS = Object.freeze([
  "wiki_financing_radar_candidates.data",
  "wiki_financing_radar_state.data",
  "wiki_pipeline_stage_checkpoints.data (owner_type=radar_candidate)",
  "wiki_jobs.payload/checkpoint/progress/result/data"
]);

function createPostgresContentObjectReferenceStore({
  query,
  withClient,
  collectReferences = collectObjectReferences,
  matchNeedle = "objects/",
  referenceScope = "postgres-current-schema"
}) {
  if (typeof query !== "function" && typeof withClient !== "function") throw new TypeError("query or withClient is required");
  if (typeof collectReferences !== "function" || typeof matchNeedle !== "string" || !matchNeedle) {
    throw new TypeError("reference scan options are required");
  }

  async function readContentObjectReferences({ maxReferences = 100000 } = {}) {
    if (!Number.isSafeInteger(maxReferences) || maxReferences < 1 || maxReferences > 1000000) {
      return Result.fail("Invalid content object reference limit", {
        code: "CONTENT_OBJECT_REFERENCE_LIMIT_INVALID", retryable: false
      });
    }
    const scan = execute => {
      const options = { collectReferences, matchNeedle, referenceScope };
      if (matchNeedle === "objects/") return scanContentObjectReferences(execute, maxReferences, options);
      if (matchNeedle === "financing-radar-sources/") {
        return scanFinancingSourceReferences(execute, maxReferences, options);
      }
      return scanReferences(execute, maxReferences, options);
    };
    if (typeof withClient !== "function") return scan(query);
    return withClient(client => withTransaction(client, async tx => {
      await tx.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
      await tx.query("SET LOCAL lock_timeout = '2s'");
      // Reference inventories are bounded scans over a small, explicit set of
      // JSON columns. Individual columns can still require cold TOAST reads, so
      // keep every statement finite without imposing one deadline on all fields.
      await tx.query("SET LOCAL statement_timeout = '30s'");
      return scan(tx.query.bind(tx));
    }));
  }

  return { readContentObjectReferences };
}

async function scanFinancingSourceReferences(query, maxReferences, options) {
  const references = new Set();
  let matchedRows = 0;
  const collect = rows => {
    matchedRows += rows.length;
    for (const row of rows) options.collectReferences(row.value, references);
    return references.size <= maxReferences;
  };
  const pattern = `%${options.matchNeedle}%`;
  for (const table of ["wiki_financing_radar_candidates", "wiki_financing_radar_state"]) {
    const remaining = maxReferences - references.size;
    const result = await query(`SELECT data AS value FROM ${table}
      WHERE data::text LIKE $1 LIMIT $2`, [pattern, remaining + 1]);
    if (!collect(result?.rows || [])) {
      return overflow(maxReferences, FINANCING_SOURCE_REFERENCE_LOCATIONS.length, matchedRows);
    }
  }
  const checkpointIds = await query(`SELECT task_id FROM wiki_pipeline_stage_checkpoints
    WHERE owner_type='radar_candidate' ORDER BY task_id LIMIT $1`, [maxReferences + 1]);
  if ((checkpointIds?.rows || []).length > maxReferences) {
    return overflow(maxReferences, FINANCING_SOURCE_REFERENCE_LOCATIONS.length, matchedRows);
  }
  for (const row of checkpointIds?.rows || []) {
    const result = await query(`SELECT data AS value FROM wiki_pipeline_stage_checkpoints
      WHERE task_id=$1 AND data::text LIKE $2`, [row.task_id, pattern]);
    if (!collect(result?.rows || [])) {
      return overflow(maxReferences, FINANCING_SOURCE_REFERENCE_LOCATIONS.length, matchedRows);
    }
  }
  const remaining = maxReferences - references.size;
  const jobs = await query(`SELECT jsonb_build_object(
      'payload', payload, 'checkpoint', checkpoint, 'progress', progress,
      'result', result, 'data', data
    ) AS value FROM wiki_jobs
    WHERE job_type IN ('financing-radar-scan', 'ingest-materials')
      AND concat_ws(' ', payload::text, checkpoint::text, progress::text, result::text, data::text) LIKE $1
    LIMIT $2`, [pattern, remaining + 1]);
  if (!collect(jobs?.rows || [])) {
    return overflow(maxReferences, FINANCING_SOURCE_REFERENCE_LOCATIONS.length, matchedRows);
  }
  return Result.ok({
    references: [...references].sort(),
    referenceScope: `${options.referenceScope}:authoritative-v1`,
    scannedColumns: FINANCING_SOURCE_REFERENCE_LOCATIONS.length,
    matchedRows
  });
}

async function scanContentObjectReferences(query, maxReferences, options) {
  const scans = [
    { table: "wiki_entries", valueSql: `SELECT data->>'companyIntroRef' AS value FROM wiki_entries
      WHERE id=ANY($1::text[]) AND data->>'companyIntroRef' LIKE $2` },
    { table: "wiki_drafts", valueSql: `SELECT data->>'companyIntroRef' AS value FROM wiki_drafts
      WHERE id=ANY($1::text[]) AND data->>'companyIntroRef' LIKE $2` },
    { table: "wiki_entry_versions", valueSql: `SELECT COALESCE(snapshot->>'companyIntroRef',
        snapshot->'data'->>'companyIntroRef') AS value FROM wiki_entry_versions
      WHERE id=ANY($1::text[]) AND COALESCE(snapshot->>'companyIntroRef',
        snapshot->'data'->>'companyIntroRef') LIKE $2` },
    { table: "wiki_sources_core", valueSql: sourceReferenceBatchStatement() }
  ];
  const references = new Set();
  let matchedRows = 0;
  const pattern = `${options.matchNeedle}%`;
  for (const scan of scans) {
    const ids = await query(`SELECT id FROM ${scan.table} ORDER BY id LIMIT $1`, [maxReferences + 1]);
    if ((ids?.rows || []).length > maxReferences) {
      return overflow(maxReferences, CONTENT_OBJECT_REFERENCE_LOCATIONS.length, matchedRows);
    }
    for (const batch of chunks((ids?.rows || []).map(row => row.id), 25)) {
      const result = await query(scan.valueSql, [batch, pattern]);
      const rows = result?.rows || [];
      matchedRows += rows.length;
      for (const row of rows) options.collectReferences(row.value, references);
      if (references.size > maxReferences) {
        return overflow(maxReferences, CONTENT_OBJECT_REFERENCE_LOCATIONS.length, matchedRows);
      }
    }
  }
  const reports = await query(`SELECT report_ref AS value FROM wiki_industry_reports
    WHERE report_ref LIKE $1 LIMIT $2`, [pattern, maxReferences - references.size + 1]);
  matchedRows += reports?.rows?.length || 0;
  for (const row of reports?.rows || []) options.collectReferences(row.value, references);
  if (references.size > maxReferences) {
    return overflow(maxReferences, CONTENT_OBJECT_REFERENCE_LOCATIONS.length, matchedRows);
  }
  return Result.ok({
    references: [...references].sort(),
    referenceScope: `${options.referenceScope}:authoritative-v1`,
    scannedColumns: CONTENT_OBJECT_REFERENCE_LOCATIONS.length,
    matchedRows
  });
}

function sourceReferenceBatchStatement() {
  return `WITH selected AS (
      SELECT data FROM wiki_sources_core WHERE id=ANY($1::text[])
    ), content_refs(value) AS (
      SELECT data->>'parsedTextRef' FROM selected
      UNION ALL SELECT data->>'extractedMarkdownRef' FROM selected
      UNION ALL SELECT page->>'rawTextRef' FROM selected
        CROSS JOIN LATERAL jsonb_array_elements(CASE
          WHEN jsonb_typeof(data->'publicPages')='array' THEN data->'publicPages'
          ELSE '[]'::jsonb END) page
      UNION ALL SELECT page->>'rawMarkdownRef' FROM selected
        CROSS JOIN LATERAL jsonb_array_elements(CASE
          WHEN jsonb_typeof(data->'publicPages')='array' THEN data->'publicPages'
          ELSE '[]'::jsonb END) page
    )
    SELECT value FROM content_refs WHERE value LIKE $2`;
}

function chunks(values, size) {
  const output = [];
  for (let index = 0; index < values.length; index += size) output.push(values.slice(index, index + size));
  return output;
}

async function scanReferences(query, maxReferences, options) {
  const columnsResult = await query(`
      SELECT column_info.table_name, column_info.column_name, column_info.data_type
      FROM information_schema.columns column_info
      JOIN information_schema.tables table_info
        ON table_info.table_schema=column_info.table_schema
       AND table_info.table_name=column_info.table_name
      WHERE column_info.table_schema=current_schema()
        AND table_info.table_type='BASE TABLE'
        AND column_info.data_type=ANY($1::text[])
      ORDER BY column_info.table_name, column_info.ordinal_position
    `, [[...SUPPORTED_TYPES]]);
  const columns = columnsResult?.rows || [];
  const references = new Set();
  let matchedRows = 0;
  for (const column of columns) {
    validateCatalogIdentifier(column.table_name);
    validateCatalogIdentifier(column.column_name);
    if (!SUPPORTED_TYPES.has(column.data_type)) {
      throw Object.assign(new Error("Unsupported reference column type"), {
        code: "CONTENT_OBJECT_REFERENCE_SCHEMA_INVALID"
      });
    }
    const identifier = `${quoteIdentifier(column.table_name)}.${quoteIdentifier(column.column_name)}`;
    const value = quoteIdentifier(column.column_name);
    const remaining = maxReferences - references.size;
    const rows = await query(`SELECT ${value} AS value FROM ${quoteIdentifier(column.table_name)}
      WHERE ${identifier}::text LIKE $1 LIMIT $2`, [`%${options.matchNeedle}%`, Math.max(1, remaining + 1)]);
    matchedRows += rows?.rows?.length || 0;
    for (const row of rows?.rows || []) {
      options.collectReferences(row.value, references);
      if (references.size > maxReferences) return overflow(maxReferences, columns.length, matchedRows);
    }
  }
  return Result.ok({
    references: [...references].sort(),
    referenceScope: options.referenceScope,
    scannedColumns: columns.length,
    matchedRows
  });
}

function overflow(maxReferences, scannedColumns, matchedRows) {
  return Result.fail("Content object reference scan exceeded its safety limit", {
    code: "CONTENT_OBJECT_REFERENCE_LIMIT_EXCEEDED", retryable: false,
    maxReferences, scannedColumns, matchedRows
  });
}

function validateCatalogIdentifier(value) {
  if (typeof value !== "string" || !value || value.includes("\0")) {
    throw Object.assign(new Error("Invalid reference catalog identifier"), {
      code: "CONTENT_OBJECT_REFERENCE_SCHEMA_INVALID"
    });
  }
}

function quoteIdentifier(value) {
  return `"${value.replace(/"/g, '""')}"`;
}

module.exports = {
  CONTENT_OBJECT_REFERENCE_LOCATIONS,
  FINANCING_SOURCE_REFERENCE_LOCATIONS,
  createPostgresContentObjectReferenceStore
};
