"use strict";

const { Result } = require("../../shared/result.js");
const { rollback, withTransaction } = require("../../shared/unit-of-work.js");
const { FUNDING_PROJECTION_SCHEMA_VERSION } = require("../../us-company/funding/funding-projection-service.js");
const {
  resolveProjectionEligibleEquityInvestors
} = require("../../us-company/funding/funding-equity-investor-projection-service.js");
const {
  createUsCompanyFundingUpdatedEvent
} = require("../../us-company/funding/funding-updated-event.js");

function createPostgresUsCompanyFundingStore({
  query,
  withClient,
  appendOutboxEventWithClient = null,
  now = () => new Date().toISOString()
} = {}) {
  async function readUsCompanyFundingBundle(companyId = "") {
    const id = String(companyId || "").trim();
    if (!id) return null;
    const [claimRows, eventRows, projectionRows] = await Promise.all([
      query("SELECT data FROM wiki_us_company_funding_claims WHERE company_id = $1 ORDER BY event_key, field_key, id", [id]),
      query("SELECT data FROM wiki_us_company_funding_events WHERE company_id = $1 ORDER BY event_date, round, id", [id]),
      query("SELECT data FROM wiki_us_company_projections WHERE company_id = $1 AND projection_type = 'funding' LIMIT 1", [id])
    ]);
    const claims = (claimRows?.rows || []).map(readFundingData).filter(Boolean);
    const canonicalEvents = (eventRows?.rows || []).map(readFundingData).filter(Boolean);
    const projection = readFundingData(projectionRows?.rows?.[0]);
    if (!claims.length && !canonicalEvents.length && !projection) return null;
    assertFundingProjectionVersion(projection, id);
    return { claims, canonicalEvents, projection };
  }

  async function replaceUsCompanyFundingBundle(companyId = "", bundle = {}) {
    const id = String(companyId || "").trim();
    if (!id) return Result.fail("US company required");
    const projection = bundle.projection && typeof bundle.projection === "object" ? bundle.projection : null;
    if (projection && Number(projection.schemaVersion) !== FUNDING_PROJECTION_SCHEMA_VERSION) {
      return Result.fail(`US funding projection v${FUNDING_PROJECTION_SCHEMA_VERSION} required`);
    }
    return withClient((client) => withTransaction(client, (tx) => replaceUsCompanyFundingBundleWithClient(tx, id, bundle, {
      appendOutboxEventWithClient,
      now
    })));
  }

  async function reconcileUsCompanyInvestorRegistry({ execute = false } = {}) {
    const inspectSql = `
      WITH eligible_investors AS (
        SELECT DISTINCT investor->>'id' AS id
        FROM wiki_us_company_funding_events event
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE
            WHEN event.data #>> '{fieldEvidence,equityInvestors,projectionEligible}' = 'true'
              AND jsonb_typeof(event.data->'equityInvestors') = 'array'
              AND jsonb_array_length(event.data->'equityInvestors') > 0
              THEN event.data->'equityInvestors'
            WHEN event.data #>> '{fieldEvidence,investors,projectionEligible}' = 'true'
              AND jsonb_typeof(event.data->'investors') = 'array'
              THEN event.data->'investors'
            ELSE '[]'::jsonb
          END
        ) investor
        WHERE COALESCE(investor->>'id', '') <> ''
      )
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE registry.data ? 'role')::int AS role_pollution,
        COUNT(*) FILTER (WHERE eligible.id IS NULL)::int AS ineligible
      FROM wiki_investor_entities registry
      LEFT JOIN eligible_investors eligible ON eligible.id = registry.id
    `;
    const before = (await query(inspectSql))?.rows?.[0] || {};
    if (!execute) return normalizeInvestorRegistryStats(before, before, false);
    await withClient((client) => withTransaction(client, async (tx) => {
      await tx.query("UPDATE wiki_investor_entities SET data = data - 'role', updated_at = now() WHERE data ? 'role'");
      await tx.query(`
        DELETE FROM wiki_investor_entities registry
        WHERE NOT EXISTS (
          SELECT 1
          FROM wiki_us_company_funding_events event
          CROSS JOIN LATERAL jsonb_array_elements(
            CASE
              WHEN event.data #>> '{fieldEvidence,equityInvestors,projectionEligible}' = 'true'
                AND jsonb_typeof(event.data->'equityInvestors') = 'array'
                AND jsonb_array_length(event.data->'equityInvestors') > 0
                THEN event.data->'equityInvestors'
              WHEN event.data #>> '{fieldEvidence,investors,projectionEligible}' = 'true'
                AND jsonb_typeof(event.data->'investors') = 'array'
                THEN event.data->'investors'
              ELSE '[]'::jsonb
            END
          ) investor
          WHERE investor->>'id' = registry.id
        )
      `);
    }));
    const after = (await query(inspectSql))?.rows?.[0] || {};
    return normalizeInvestorRegistryStats(before, after, true);
  }

  return { readUsCompanyFundingBundle, replaceUsCompanyFundingBundle, reconcileUsCompanyInvestorRegistry };
}

async function replaceUsCompanyFundingBundleWithClient(tx, companyId, bundle = {}, options = {}) {
  const claims = Array.isArray(bundle.claims) ? bundle.claims : [];
  const canonicalEvents = Array.isArray(bundle.canonicalEvents) ? bundle.canonicalEvents : [];
  const projection = bundle.projection && typeof bundle.projection === "object" ? bundle.projection : null;
  if (projection && Number(projection.schemaVersion) !== FUNDING_PROJECTION_SCHEMA_VERSION) {
    return rollback(Result.fail(`US funding projection v${FUNDING_PROJECTION_SCHEMA_VERSION} required`));
  }
  await tx.query("DELETE FROM wiki_us_company_funding_claims WHERE company_id = $1", [companyId]);
  await tx.query("DELETE FROM wiki_us_company_funding_events WHERE company_id = $1", [companyId]);
  for (const claim of claims) await insertFundingClaim(tx, companyId, claim);
  for (const event of canonicalEvents) {
    const investorProjection = resolveProjectionEligibleEquityInvestors(event);
    if (investorProjection.projectionEligible) {
      await upsertFundingInvestors(tx, investorProjection.investors);
    }
    await insertFundingEvent(tx, companyId, event);
  }
  if (projection) await upsertFundingProjection(tx, companyId, projection);
  else await tx.query("DELETE FROM wiki_us_company_projections WHERE company_id = $1 AND projection_type = 'funding'", [companyId]);
  if (typeof options.appendOutboxEventWithClient === "function") {
    await options.appendOutboxEventWithClient(tx, createUsCompanyFundingUpdatedEvent({
      companyId,
      projection,
      canonicalEvents,
      occurredAt: options.now?.() || new Date().toISOString()
    }));
  }
  return {
    ok: true,
    companyId,
    claims: claims.length,
    canonicalEvents: canonicalEvents.length,
    sourceRevision: projection?.sourceRevision || ""
  };
}

async function insertFundingClaim(tx, companyId, claim = {}) {
  await tx.query(`
    INSERT INTO wiki_us_company_funding_claims (id, company_id, event_key, field_key, status, confidence, data, updated_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, now())
  `, [claim.id, companyId, claim.metadata?.fundingEventKey || "", claim.fieldKey || "", claim.status || "", Number(claim.confidence || 0), JSON.stringify(claim)]);
}

async function insertFundingEvent(tx, companyId, event = {}) {
  await tx.query(`
    INSERT INTO wiki_us_company_funding_events (id, company_id, event_date, round, data, updated_at)
    VALUES ($1, $2, $3, $4, $5::jsonb, now())
  `, [event.id, companyId, event.date || "", event.round || "", JSON.stringify(event)]);
}

async function upsertFundingInvestors(tx, investors = []) {
  for (const investor of Array.isArray(investors) ? investors : []) {
    if (!investor?.id || !investor?.normalizedName) continue;
    const registryEntity = {
      id: investor.id,
      name: investor.name || "",
      normalizedName: investor.normalizedName,
      entityType: investor.entityType || "unknown"
    };
    await tx.query(`
      INSERT INTO wiki_investor_entities (id, name, normalized_name, data, updated_at)
      VALUES ($1, $2, $3, $4::jsonb, now())
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        normalized_name = EXCLUDED.normalized_name,
        data = (CASE
          WHEN COALESCE((wiki_investor_entities.data->>'typeConflict')::boolean, false) THEN wiki_investor_entities.data
          WHEN COALESCE(wiki_investor_entities.data->>'entityType', 'unknown') IN ('organization', 'person')
            AND COALESCE(EXCLUDED.data->>'entityType', 'unknown') = 'unknown' THEN wiki_investor_entities.data
          WHEN COALESCE(wiki_investor_entities.data->>'entityType', 'unknown') IN ('organization', 'person')
            AND COALESCE(EXCLUDED.data->>'entityType', 'unknown') IN ('organization', 'person')
            AND wiki_investor_entities.data->>'entityType' <> EXCLUDED.data->>'entityType'
            THEN jsonb_set(jsonb_set(EXCLUDED.data, '{entityType}', '"unknown"'::jsonb), '{typeConflict}', 'true'::jsonb)
          ELSE EXCLUDED.data
        END) - 'role',
        updated_at = now()
    `, [registryEntity.id, registryEntity.name, registryEntity.normalizedName, JSON.stringify(registryEntity)]);
  }
}

async function upsertFundingProjection(tx, companyId, projection) {
  await tx.query(`
    INSERT INTO wiki_us_company_projections (company_id, projection_type, schema_version, source_revision, source_hash, data, updated_at)
    VALUES ($1, 'funding', $2, $3, $4, $5::jsonb, now())
    ON CONFLICT (company_id, projection_type) DO UPDATE SET
      schema_version = EXCLUDED.schema_version,
      source_revision = EXCLUDED.source_revision,
      source_hash = EXCLUDED.source_hash,
      data = EXCLUDED.data,
      updated_at = now()
  `, [companyId, Number(projection.schemaVersion), projection.sourceRevision || "", projection.sourceHash || "", JSON.stringify(projection)]);
}

function normalizeInvestorRegistryStats(before = {}, after = {}, executed = false) {
  return {
    ok: true,
    executed,
    before: {
      total: Number(before.total || 0),
      rolePollution: Number(before.role_pollution || 0),
      ineligible: Number(before.ineligible || 0)
    },
    after: {
      total: Number(after.total || 0),
      rolePollution: Number(after.role_pollution || 0),
      ineligible: Number(after.ineligible || 0)
    }
  };
}

function assertFundingProjectionVersion(projection, companyId) {
  if (!projection || Number(projection.schemaVersion) === FUNDING_PROJECTION_SCHEMA_VERSION) return;
  const error = new Error(`US company ${companyId} has unsupported funding projection v${projection.schemaVersion || "unknown"}`);
  error.code = "US_FUNDING_PROJECTION_VERSION_UNSUPPORTED";
  throw error;
}

function readFundingData(row) {
  return row?.data && typeof row.data === "object" ? row.data : null;
}

module.exports = {
  createPostgresUsCompanyFundingStore,
  replaceUsCompanyFundingBundleWithClient
};
