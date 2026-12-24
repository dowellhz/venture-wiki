"use strict";

class PostgresEntryQualityDecisionStore {
  constructor({ query } = {}) {
    if (typeof query !== "function") throw new Error("query is required");
    this.query = query;
  }

  async appendDecision(decision) {
    return appendDecisionWithQuery(this.query, decision);
  }

  async appendDecisionWithClient(client, decision) {
    if (typeof client?.query !== "function") throw new Error("transaction client is required");
    return appendDecisionWithQuery(client.query.bind(client), decision);
  }

  async readLatestDecision({ subjectType, subjectId } = {}) {
    const result = await this.query(`
      SELECT *
      FROM wiki_entry_quality_decisions
      WHERE subject_type = $1 AND subject_id = $2
      ORDER BY decided_at DESC, decision_id DESC
      LIMIT 1
    `, [requiredString(subjectType, "subjectType"), requiredString(subjectId, "subjectId")]);
    return result?.rows?.[0] ? toQualityDecision(result.rows[0]) : null;
  }
}

async function appendDecisionWithQuery(query, decision = {}) {
  const result = await query(`
    INSERT INTO wiki_entry_quality_decisions (
      decision_id, subject_type, subject_id, content_revision, entry_revision,
      draft_id, policy_profile, policy_version, decision_fingerprint, outcome,
      gate_decision, quality_status, quality_score, findings, details, decided_by, decided_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
      $11, $12, $13, $14::jsonb, $15::jsonb, $16, $17::timestamptz
    )
    ON CONFLICT (subject_type, subject_id, content_revision, policy_version, decision_fingerprint) DO NOTHING
    RETURNING decision_id
  `, [
    requiredString(decision.decisionId, "decisionId"),
    requiredString(decision.subjectType, "subjectType"),
    requiredString(decision.subjectId, "subjectId"),
    requiredString(decision.contentRevision, "contentRevision"),
    decision.entryRevision,
    String(decision.draftId || ""),
    String(decision.policyProfile || "default"),
    requiredString(decision.policyVersion, "policyVersion"),
    requiredString(decision.decisionFingerprint, "decisionFingerprint"),
    requiredString(decision.outcome, "outcome"),
    String(decision.gateDecision || ""),
    String(decision.qualityStatus || ""),
    decision.qualityScore,
    JSON.stringify(decision.findings || []),
    JSON.stringify(decision.details || {}),
    requiredString(decision.decidedBy, "decidedBy"),
    requiredString(decision.decidedAt, "decidedAt")
  ]);
  return {
    appended: Boolean(result?.rows?.length),
    decisionId: result?.rows?.[0]?.decision_id || decision.decisionId
  };
}

function toQualityDecision(row = {}) {
  return {
    decisionId: String(row.decision_id || ""),
    subjectType: String(row.subject_type || ""),
    subjectId: String(row.subject_id || ""),
    contentRevision: String(row.content_revision || ""),
    entryRevision: row.entry_revision === null ? null : Number(row.entry_revision),
    draftId: String(row.draft_id || ""),
    policyProfile: String(row.policy_profile || ""),
    policyVersion: String(row.policy_version || ""),
    decisionFingerprint: String(row.decision_fingerprint || ""),
    outcome: String(row.outcome || ""),
    gateDecision: String(row.gate_decision || ""),
    qualityStatus: String(row.quality_status || ""),
    qualityScore: row.quality_score === null ? null : Number(row.quality_score),
    findings: Array.isArray(row.findings) ? row.findings : [],
    details: row.details && typeof row.details === "object" ? row.details : {},
    decidedBy: String(row.decided_by || ""),
    decidedAt: row.decided_at ? new Date(row.decided_at).toISOString() : ""
  };
}

function requiredString(value, label) {
  const normalized = String(value || "").trim();
  if (!normalized) throw new Error(`${label} is required`);
  return normalized;
}

module.exports = {
  PostgresEntryQualityDecisionStore,
  appendDecisionWithQuery,
  toQualityDecision
};
