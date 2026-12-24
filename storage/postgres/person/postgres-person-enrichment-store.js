"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");

function createPostgresPersonEnrichmentStore({
  query,
  withClient,
  readEntryById,
  prepareEntryForStorage,
  upsertEntryWithClient,
  upsertIndustryReportWithClient
} = {}) {
  async function readPersonEnrichmentState(entryId) {
    const person = await readEntryById(entryId);
    if (!person) return { entries: [] };
    const companies = await query(`
      SELECT id, title,
             CASE WHEN jsonb_typeof(data->'companyAliases') = 'array' THEN data->'companyAliases' ELSE '[]'::jsonb END AS company_aliases,
             CASE WHEN jsonb_typeof(data->'aliases') = 'array' THEN data->'aliases' ELSE '[]'::jsonb END AS aliases
      FROM wiki_entries
      WHERE entry_type = '公司'
      ORDER BY id
    `);
    return {
      entries: [
        person,
        ...(companies.rows || []).map((row) => ({
          id: String(row.id || ""),
          title: String(row.title || ""),
          type: "公司",
          companyAliases: Array.isArray(row.company_aliases) ? row.company_aliases : [],
          aliases: Array.isArray(row.aliases) ? row.aliases : []
        })).filter((entry) => entry.id)
      ]
    };
  }

  async function readPersonEnrichmentCompanies(personId, companyIds = []) {
    const id = String(personId || "").trim();
    const ids = Array.from(new Set((companyIds || []).map(value => String(value || "").trim()).filter(Boolean)));
    if (!id && !ids.length) return [];
    const result = await query(`
      SELECT data, revision
      FROM wiki_entries
      WHERE entry_type = '公司'
        AND (
          id = ANY($1::text[])
          OR EXISTS (
            SELECT 1
            FROM jsonb_array_elements(CASE WHEN jsonb_typeof(data->'peopleLinks') = 'array' THEN data->'peopleLinks' ELSE '[]'::jsonb END) AS link(value)
            WHERE link.value->>'personEntryId' = $2
          )
        )
      ORDER BY id
    `, [ids, id]);
    return (result.rows || []).map((row) => ({
      ...(row.data || {}),
      entryRevision: Number(row.revision || 0)
    })).filter((entry) => entry.id);
  }

  async function commitPersonEnrichmentEntries(entries = []) {
    const records = (Array.isArray(entries) ? entries : []).filter((entry) => entry?.id);
    if (!records.length || !records.some((entry) => entry.type === "人物")) {
      return Result.fail("person enrichment entries required");
    }
    const expected = new Map();
    for (const entry of records) {
      const revision = normalizeRevision(entry.entryRevision);
      if (revision === null) {
        return Result.fail("person enrichment entry revision required", {
          code: "PERSON_ENRICHMENT_REVISION_REQUIRED",
          entryId: entry.id
        });
      }
      expected.set(String(entry.id), revision);
    }
    const ids = Array.from(expected.keys()).sort();
    return withClient(client => withTransaction(client, async tx => {
      const locked = await tx.query(`
        SELECT id, revision
        FROM wiki_entries
        WHERE id = ANY($1::text[])
        ORDER BY id
        FOR UPDATE
      `, [ids]);
      const actual = new Map((locked.rows || []).map((row) => [String(row.id), Number(row.revision || 0)]));
      const conflictId = ids.find(id => actual.get(id) !== expected.get(id));
      if (conflictId) {
        return Result.fail("Person enrichment input changed", {
          code: "PERSON_ENRICHMENT_INPUT_CONFLICT",
          entryId: conflictId,
          expectedRevision: expected.get(conflictId),
          actualRevision: actual.has(conflictId) ? actual.get(conflictId) : null,
          staleWriteRejected: true,
          retryable: true
        });
      }
      for (const entry of records) {
        const prepared = await prepareEntryForStorage(entry);
        await upsertEntryWithClient(tx, prepared.entry);
        if (prepared.industryReport) await upsertIndustryReportWithClient(tx, prepared.industryReport);
      }
      return Result.ok({
        entryIds: records.map((entry) => entry.id),
        revisions: Object.fromEntries(records.map((entry) => [entry.id, expected.get(String(entry.id)) + 1]))
      });
    }).catch(error => Result.fail(error)));
  }

  return { readPersonEnrichmentState, readPersonEnrichmentCompanies, commitPersonEnrichmentEntries };
}

function normalizeRevision(value) {
  if (value === null || value === undefined || value === "") return null;
  const revision = Number(value);
  return Number.isSafeInteger(revision) && revision >= 0 ? revision : null;
}

module.exports = { createPostgresPersonEnrichmentStore };
