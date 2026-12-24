"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../../../shared/result.js");
const { rollback, withTransaction } = require("../../../shared/unit-of-work.js");
const { deleteEntryDerivedRowsWithClient } = require("../postgres-entry-write-store.js");
const {
  createEntityAlias,
  createEntityIdentity
} = require("../../../identity/entity-identity.js");

function createPostgresPersonIdentityMergeStore({
  withClient,
  prepareEntryForStorage,
  upsertEntryWithClient,
  upsertIndustryReportWithClient = async () => {},
  upsertSourceWithClient,
  recordEntryVersionWithClient,
  appendAuditEventWithClient,
  stableHash,
  dateOrNull
} = {}) {
  async function commitPersonIdentityMerge({
    survivor,
    duplicate,
    changedCompanies = [],
    actor = "identity-reviewer",
    decision = {},
    decidedAt = new Date().toISOString()
  } = {}) {
    if (!survivor?.id || !duplicate?.id || survivor.id === duplicate.id) {
      return Result.fail("survivor and duplicate are required");
    }
    if (typeof withClient !== "function") return Result.fail("transaction boundary is required");
    return withClient((client) => withTransaction(client, async (tx) => {
      const entries = dedupeEntries([survivor, duplicate, ...changedCompanies]);
      const conflict = await lockAndValidateEntries(tx, entries);
      if (conflict) return rollback(conflict);

      const reason = `人工确认人物合并：${duplicate.title || duplicate.id} -> ${survivor.title || survivor.id}`;
      const version = await recordEntryVersionWithClient(tx, {
        entry: survivor,
        actor,
        reason,
        source: "person_identity_merge"
      });
      if (!version?.ok) return rollback(Result.fail(version?.error || "Entry version write failed"));
      const versionedSurvivor = {
        ...survivor,
        currentVersionId: version.id,
        currentVersionNo: version.versionNo
      };
      await persistEntry(tx, versionedSurvivor);
      for (const company of changedCompanies) await persistEntry(tx, company);
      const identityRedirect = await recordPersonIdentityRedirectWithClient(tx, {
        survivor: versionedSurvivor,
        duplicate,
        actor,
        decision,
        decidedAt
      });
      await reassignDuplicateSources(tx, duplicate, survivor.id);
      await deleteEntryDerivedRowsWithClient(tx, duplicate.id);
      await tx.query("DELETE FROM wiki_entries WHERE id = $1", [duplicate.id]);

      const auditEvent = buildMergeAuditEvent({
        survivor: versionedSurvivor,
        duplicate,
        changedCompanies,
        actor,
        decision,
        decidedAt
      });
      await appendAuditEventWithClient(tx, auditEvent);
      return Result.ok({
        survivorId: survivor.id,
        duplicateId: duplicate.id,
        versionId: version.id,
        versionNo: version.versionNo,
        changedCompanyIds: changedCompanies.map((entry) => entry.id),
        identityRedirect,
        auditEventId: auditEvent.id
      });
    }).catch((error) => Result.fail(error)));
  }

  async function persistEntry(tx, entry) {
    const prepared = await prepareEntryForStorage(entry);
    await upsertEntryWithClient(tx, prepared.entry);
    if (prepared.industryReport) await upsertIndustryReportWithClient(tx, prepared.industryReport);
  }

  async function reassignDuplicateSources(tx, duplicate, survivorId) {
    const sourceIds = uniqueStrings(duplicate.sourceIds);
    if (!sourceIds.length) return;
    const result = await tx.query(
      "SELECT data FROM wiki_sources_core WHERE id = ANY($1::text[]) FOR UPDATE",
      [sourceIds]
    );
    for (const row of result.rows || []) {
      const source = row.data || {};
      const usedBy = uniqueStrings([...(source.usedBy || []).filter((id) => id !== duplicate.id), survivorId]);
      await upsertSourceWithClient(tx, { ...source, usedBy }, { stableHash, dateOrNull });
    }
  }

  return { commitPersonIdentityMerge };
}

async function recordPersonIdentityRedirectWithClient(client, {
  survivor,
  duplicate,
  actor,
  decision,
  decidedAt
} = {}) {
  const survivorIdentity = await ensurePersonIdentityWithClient(client, survivor, decidedAt);
  const duplicateIdentity = await ensurePersonIdentityWithClient(client, duplicate, decidedAt);
  const redirectId = `identity-redirect-${createHash("sha256")
    .update(`${duplicateIdentity.identityId}:${survivorIdentity.identityId}`)
    .digest("hex")}`;
  await client.query(`
    UPDATE wiki_entity_identity_redirects
    SET target_identity_id = $2,
        reason = reason || '; redirect chain flattened during person merge'
    WHERE target_identity_id = $1
      AND source_identity_id <> $2
  `, [duplicateIdentity.identityId, survivorIdentity.identityId]);
  await client.query(`
    UPDATE wiki_entity_identities
    SET status = 'merged',
        revision = revision + 1,
        data = data || jsonb_build_object(
          'redirectIdentityId', $2::text,
          'redirectResourceId', $3::text,
          'mergedAt', $4::text
        ),
        updated_at = $4::timestamptz
    WHERE identity_id = $1
  `, [duplicateIdentity.identityId, survivorIdentity.identityId, survivor.id, decidedAt]);
  await client.query(`
    INSERT INTO wiki_entity_identity_redirects (
      redirect_id, source_identity_id, target_identity_id,
      reason, decision_id, actor, created_at
    ) VALUES ($1, $2, $3, $4, NULLIF($5, ''), $6, $7::timestamptz)
    ON CONFLICT (source_identity_id) DO UPDATE SET
      target_identity_id = EXCLUDED.target_identity_id,
      reason = EXCLUDED.reason,
      decision_id = EXCLUDED.decision_id,
      actor = EXCLUDED.actor
  `, [
    redirectId,
    duplicateIdentity.identityId,
    survivorIdentity.identityId,
    String(decision.reason || "person identity merge"),
    String(decision.decisionId || ""),
    String(actor || "identity-reviewer"),
    decidedAt
  ]);
  return {
    redirectId,
    sourceIdentityId: duplicateIdentity.identityId,
    targetIdentityId: survivorIdentity.identityId
  };
}

async function ensurePersonIdentityWithClient(client, entry, now) {
  const existing = await client.query(`
    SELECT identity_id
    FROM wiki_entity_identities
    WHERE entity_type = 'person'
      AND canonical_resource_type = 'wiki_entry'
      AND canonical_resource_id = $1
      AND status = 'active'
    FOR UPDATE
  `, [entry.id]);
  if (existing.rows?.[0]?.identity_id) {
    return { identityId: String(existing.rows[0].identity_id) };
  }
  const identity = createEntityIdentity({
    entityType: "person",
    name: entry.title,
    scopeKey: `resource:${entry.id}`,
    canonicalResourceType: "wiki_entry",
    canonicalResourceId: entry.id,
    data: { status: entry.status || "", entryRevision: Number(entry.entryRevision || 0) },
    now
  });
  const alias = createEntityAlias({
    identityId: identity.identityId,
    entityType: "person",
    alias: entry.title,
    scopeKey: identity.scopeKey,
    sourceType: "person_identity_merge",
    confidence: 1,
    evidence: { entryId: entry.id }
  });
  await client.query(`
    INSERT INTO wiki_entity_identities (
      identity_id, entity_type, canonical_key, scope_key,
      canonical_resource_type, canonical_resource_id, status, revision,
      data, created_at, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::timestamptz, $11::timestamptz)
  `, [
    identity.identityId, identity.entityType, identity.canonicalKey, identity.scopeKey,
    identity.canonicalResourceType, identity.canonicalResourceId, identity.status,
    identity.revision, JSON.stringify(identity.data), identity.createdAt, identity.updatedAt
  ]);
  await client.query(`
    INSERT INTO wiki_entity_aliases (
      alias_id, identity_id, entity_type, alias_key, alias_text,
      locale, source_type, confidence, evidence, status
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
    ON CONFLICT (identity_id, alias_key) DO NOTHING
  `, [
    alias.aliasId, alias.identityId, alias.entityType, alias.aliasKey, alias.aliasText,
    alias.locale, alias.sourceType, alias.confidence, JSON.stringify(alias.evidence), alias.status
  ]);
  return identity;
}

async function lockAndValidateEntries(client, entries = []) {
  const ids = entries.map((entry) => entry.id).sort();
  const result = await client.query(
    "SELECT id, revision FROM wiki_entries WHERE id = ANY($1::text[]) ORDER BY id FOR UPDATE",
    [ids]
  );
  const revisions = new Map((result.rows || []).map((row) => [String(row.id), Number(row.revision || 0)]));
  for (const entry of entries) {
    if (!revisions.has(entry.id)) return Result.fail("Entry not found", { code: "ENTRY_NOT_FOUND", entryId: entry.id });
    const expected = Number(entry.entryRevision);
    if (!Number.isSafeInteger(expected) || expected < 0) {
      return Result.fail("Entry revision required", { code: "ENTRY_REVISION_REQUIRED", entryId: entry.id });
    }
    const actual = revisions.get(entry.id);
    if (actual !== expected) {
      return Result.fail("Entry revision conflict", {
        code: "ENTRY_REVISION_CONFLICT",
        entryId: entry.id,
        expectedRevision: expected,
        actualRevision: actual,
        staleWriteRejected: true
      });
    }
  }
  return null;
}

function buildMergeAuditEvent({ survivor, duplicate, changedCompanies, actor, decision, decidedAt }) {
  const identity = [survivor.id, duplicate.id, survivor.entryRevision, duplicate.entryRevision].join(":");
  return {
    id: `audit-person-identity-merge-${createHash("sha256").update(identity).digest("hex")}`,
    type: "person.duplicate_merge.applied",
    at: decidedAt,
    detail: {
      actor,
      survivorId: survivor.id,
      duplicateId: duplicate.id,
      decision: normalizeDecision(decision),
      changedCompanyIds: changedCompanies.map((entry) => entry.id)
    }
  };
}

function normalizeDecision(decision = {}) {
  return {
    samePerson: decision.samePerson === true,
    confidence: Number(decision.confidence || 0),
    recommendedAction: String(decision.recommendedAction || ""),
    reason: String(decision.reason || "")
  };
}

function dedupeEntries(entries = []) {
  return Array.from(new Map(entries.filter((entry) => entry?.id).map((entry) => [entry.id, entry])).values());
}

function uniqueStrings(values = []) {
  return Array.from(new Set((values || []).map((value) => String(value || "").trim()).filter(Boolean)));
}

module.exports = {
  buildMergeAuditEvent,
  createPostgresPersonIdentityMergeStore,
  ensurePersonIdentityWithClient,
  recordPersonIdentityRedirectWithClient,
  lockAndValidateEntries
};
