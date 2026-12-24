"use strict";

const { withTransaction } = require("../../../shared/unit-of-work.js");

function createPostgresUsCompanyDiscoveryEntityRepository({ query, withClient } = {}) {
  async function readDiscoveryEntityIdentityMatches({
    canonicalName = "",
    websiteDomain = ""
  } = {}) {
    const result = await query(`
      SELECT data
      FROM wiki_us_company_entity_candidates
      WHERE status <> 'unresolved'
        AND (
          ($1 <> '' AND lower(canonical_name) = lower($1))
          OR ($2 <> '' AND website_domain = lower($2))
        )
      ORDER BY last_seen_at DESC
      LIMIT 10
    `, [String(canonicalName || ""), String(websiteDomain || "").toLowerCase()]);
    return (result?.rows || []).map((row) => row.data);
  }

  async function upsertDiscoveryEntityCandidate(candidate = {}) {
    return executeEntityUpsert(query, candidate);
  }

  async function executeEntityUpsert(runQuery, candidate = {}) {
    const result = await runQuery(`
      INSERT INTO wiki_us_company_entity_candidates (
        id, entity_key, status, canonical_name, website_domain,
        first_seen_at, last_seen_at, data
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
      ON CONFLICT (entity_key) WHERE entity_key <> '' DO UPDATE SET
        status = CASE WHEN EXCLUDED.status <> 'unresolved' THEN EXCLUDED.status
          ELSE wiki_us_company_entity_candidates.status END,
        canonical_name = CASE WHEN EXCLUDED.canonical_name <> '' THEN EXCLUDED.canonical_name
          ELSE wiki_us_company_entity_candidates.canonical_name END,
        last_seen_at = GREATEST(wiki_us_company_entity_candidates.last_seen_at, EXCLUDED.last_seen_at),
        website_domain = CASE WHEN EXCLUDED.website_domain <> '' THEN EXCLUDED.website_domain
          ELSE wiki_us_company_entity_candidates.website_domain END,
        data = wiki_us_company_entity_candidates.data || EXCLUDED.data ||
          jsonb_build_object(
            'id', wiki_us_company_entity_candidates.id,
            'firstSeenAt', wiki_us_company_entity_candidates.first_seen_at,
            'observationCount',
            COALESCE((wiki_us_company_entity_candidates.data->>'observationCount')::int, 1) + 1,
            'eventKeys', (
              SELECT COALESCE(jsonb_agg(DISTINCT item), '[]'::jsonb)
              FROM jsonb_array_elements(
                COALESCE(wiki_us_company_entity_candidates.data->'eventKeys', '[]'::jsonb)
                || COALESCE(EXCLUDED.data->'eventKeys', '[]'::jsonb)
              ) AS values(item)
            ),
            'sourceUrls', (
              SELECT COALESCE(jsonb_agg(DISTINCT item), '[]'::jsonb)
              FROM jsonb_array_elements(
                COALESCE(wiki_us_company_entity_candidates.data->'sourceUrls', '[]'::jsonb)
                || COALESCE(EXCLUDED.data->'sourceUrls', '[]'::jsonb)
              ) AS values(item)
            ),
            'resolution', COALESCE(EXCLUDED.data->'resolution',
              wiki_us_company_entity_candidates.data->'resolution')
          )
      RETURNING data
    `, [
      candidate.id, candidate.entityKey, candidate.status, candidate.canonicalName,
      candidate.websiteDomain, candidate.firstSeenAt, candidate.lastSeenAt,
      JSON.stringify(candidate)
    ]);
    return result?.rows?.[0]?.data || candidate;
  }

  async function resolveDiscoveryEventEntities(eventKey = "", eventPatch = {}, entities = []) {
    const write = async (tx) => {
      for (const entity of entities) await executeEntityUpsert(tx.query.bind(tx), entity);
      const result = await tx.query(`
        UPDATE wiki_us_company_discovery_events
        SET status = 'entity_resolved',
            company_name = CASE WHEN $2 <> '' THEN $2 ELSE company_name END,
            data = data || $3::jsonb || jsonb_build_object('status', 'entity_resolved')
        WHERE event_key = $1
        RETURNING data
      `, [eventKey, String(eventPatch.companyName || ""), JSON.stringify(eventPatch)]);
      return result?.rows?.[0]?.data || null;
    };
    if (typeof withClient === "function") {
      return withClient((client) => withTransaction(client, write));
    }
    return write({ query });
  }

  async function resolveDiscoveryEventEntitiesOwned(eventKey = "", processingAttemptId = "", eventPatch = {}, entities = []) {
    const write = async (tx) => {
      const owned = await tx.query(`
        SELECT id FROM wiki_us_company_discovery_events
        WHERE event_key = $1 AND status = 'extracting'
          AND data->>'processingAttemptId' = $2
        FOR UPDATE
      `, [eventKey, processingAttemptId]);
      if (!owned?.rows?.length) return null;
      for (const entity of entities) await executeEntityUpsert(tx.query.bind(tx), entity);
      const result = await tx.query(`
        UPDATE wiki_us_company_discovery_events
        SET status = 'entity_resolved',
            company_name = CASE WHEN $3 <> '' THEN $3 ELSE company_name END,
            data = data || $4::jsonb || jsonb_build_object('status', 'entity_resolved')
        WHERE event_key = $1 AND data->>'processingAttemptId' = $2
        RETURNING data
      `, [eventKey, processingAttemptId, String(eventPatch.companyName || ""), JSON.stringify(eventPatch)]);
      return result?.rows?.[0]?.data || null;
    };
    if (typeof withClient === "function") return withClient((client) => withTransaction(client, write));
    return write({ query });
  }

  return {
    readDiscoveryEntityIdentityMatches,
    resolveDiscoveryEventEntities,
    resolveDiscoveryEventEntitiesOwned,
    upsertDiscoveryEntityCandidate
  };
}

module.exports = { createPostgresUsCompanyDiscoveryEntityRepository };
