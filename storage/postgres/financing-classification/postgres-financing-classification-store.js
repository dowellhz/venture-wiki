"use strict";

function createPostgresFinancingClassificationStore({ query } = {}) {
  if (typeof query !== "function") throw new TypeError("financing classification store query required");

  async function readCurrentAssessments({ eventIds = [], topics = [] } = {}) {
    const safeEventIds = normalizeStrings(eventIds);
    const safeTopics = normalizeStrings(topics);
    if (!safeEventIds.length || !safeTopics.length) return [];
    const result = await query(`
      SELECT DISTINCT ON (event_id, topic) *
      FROM wiki_financing_topic_assessments
      WHERE event_id = ANY($1::text[])
        AND topic = ANY($2::text[])
      ORDER BY event_id, topic, assessed_at DESC, updated_at DESC
    `, [safeEventIds, safeTopics]);
    return (result?.rows || []).map(mapAssessmentRow);
  }

  async function upsertAssessments(assessments = []) {
    const records = (Array.isArray(assessments) ? assessments : []).filter((item) => item?.id && item?.eventId && item?.topic);
    if (!records.length) return { ok: true, changed: 0 };
    const result = await query(`
      INSERT INTO wiki_financing_topic_assessments (
        id, event_id, company_id, company_name, topic, decision, confidence,
        primary_vertical, layer, sub_sector, method, reason, evidence,
        source_revision, taxonomy_version, classifier_version,
        requires_manual_review, assessed_at, updated_at
      )
      SELECT
        item.id, item.event_id, item.company_id, item.company_name, item.topic,
        item.decision, item.confidence, item.primary_vertical, item.layer,
        item.sub_sector, item.method, item.reason, item.evidence,
        item.source_revision, item.taxonomy_version, item.classifier_version,
        item.requires_manual_review, item.assessed_at, item.updated_at
      FROM jsonb_to_recordset($1::jsonb) AS item(
        id text, event_id text, company_id text, company_name text, topic text,
        decision text, confidence double precision, primary_vertical text,
        layer text, sub_sector text, method text, reason text, evidence jsonb,
        source_revision text, taxonomy_version text, classifier_version text,
        requires_manual_review boolean, assessed_at timestamptz, updated_at timestamptz
      )
      ON CONFLICT (event_id, topic, source_revision, taxonomy_version, classifier_version)
      DO UPDATE SET
        decision = EXCLUDED.decision,
        confidence = EXCLUDED.confidence,
        primary_vertical = EXCLUDED.primary_vertical,
        layer = EXCLUDED.layer,
        sub_sector = EXCLUDED.sub_sector,
        method = EXCLUDED.method,
        reason = EXCLUDED.reason,
        evidence = EXCLUDED.evidence,
        requires_manual_review = EXCLUDED.requires_manual_review,
        assessed_at = EXCLUDED.assessed_at,
        updated_at = EXCLUDED.updated_at
    `, [JSON.stringify(records.map(toAssessmentRecord))]);
    return { ok: true, changed: Number(result?.rowCount || records.length) };
  }

  async function upsertReportManifest(manifest = {}) {
    const result = await query(`
      INSERT INTO wiki_financing_report_manifests (
        id, revision, report_kind, topic, from_date, to_date,
        input_count, selected_count, uncertain_count, event_ids,
        assessments, warnings, generated_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $5::date, $6::date,
        $7, $8, $9, $10::jsonb, $11::jsonb, $12::jsonb,
        $13::timestamptz, $13::timestamptz
      )
      ON CONFLICT (revision) DO UPDATE SET
        input_count = EXCLUDED.input_count,
        selected_count = EXCLUDED.selected_count,
        uncertain_count = EXCLUDED.uncertain_count,
        event_ids = EXCLUDED.event_ids,
        assessments = EXCLUDED.assessments,
        warnings = EXCLUDED.warnings,
        updated_at = EXCLUDED.updated_at
      RETURNING *
    `, [
      manifest.id,
      manifest.revision,
      manifest.reportKind,
      manifest.topic,
      manifest.from || null,
      manifest.to || null,
      Number(manifest.inputCount || 0),
      Number(manifest.selectedCount || 0),
      Number(manifest.uncertainCount || 0),
      JSON.stringify(manifest.eventIds || []),
      JSON.stringify(manifest.assessments || []),
      JSON.stringify(manifest.warnings || []),
      manifest.generatedAt || new Date().toISOString()
    ]);
    return mapManifestRow(result?.rows?.[0]);
  }

  async function readReportManifest(revision) {
    const result = await query(`
      SELECT * FROM wiki_financing_report_manifests
      WHERE revision = $1
      LIMIT 1
    `, [String(revision || "").trim()]);
    return mapManifestRow(result?.rows?.[0]);
  }

  return {
    readCurrentAssessments,
    readReportManifest,
    upsertAssessments,
    upsertReportManifest
  };
}

function toAssessmentRecord(item = {}) {
  const timestamp = item.assessedAt || new Date().toISOString();
  return {
    id: item.id,
    event_id: item.eventId,
    company_id: item.companyId || "",
    company_name: item.companyName || "",
    topic: item.topic,
    decision: item.decision || "uncertain",
    confidence: Number(item.confidence || 0),
    primary_vertical: item.primaryVertical || "",
    layer: item.layer || "",
    sub_sector: item.subSector || "",
    method: item.method || "unresolved",
    reason: item.reason || "",
    evidence: Array.isArray(item.evidence) ? item.evidence : [],
    source_revision: item.sourceRevision || "",
    taxonomy_version: item.taxonomyVersion || "",
    classifier_version: item.classifierVersion || "",
    requires_manual_review: Boolean(item.requiresManualReview),
    assessed_at: timestamp,
    updated_at: timestamp
  };
}

function mapAssessmentRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    eventId: row.event_id,
    companyId: row.company_id || "",
    companyName: row.company_name || "",
    topic: row.topic,
    decision: row.decision,
    included: row.decision === "included",
    confidence: Number(row.confidence || 0),
    primaryVertical: row.primary_vertical || "",
    layer: row.layer || "",
    subSector: row.sub_sector || "",
    method: row.method || "unresolved",
    reason: row.reason || "",
    evidence: Array.isArray(row.evidence) ? row.evidence : [],
    sourceRevision: row.source_revision || "",
    taxonomyVersion: row.taxonomy_version || "",
    classifierVersion: row.classifier_version || "",
    requiresManualReview: Boolean(row.requires_manual_review),
    assessedAt: toIso(row.assessed_at)
  };
}

function mapManifestRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    revision: row.revision,
    reportKind: row.report_kind,
    topic: row.topic,
    from: toDate(row.from_date),
    to: toDate(row.to_date),
    inputCount: Number(row.input_count || 0),
    selectedCount: Number(row.selected_count || 0),
    uncertainCount: Number(row.uncertain_count || 0),
    eventIds: Array.isArray(row.event_ids) ? row.event_ids : [],
    assessments: Array.isArray(row.assessments) ? row.assessments : [],
    warnings: Array.isArray(row.warnings) ? row.warnings : [],
    generatedAt: toIso(row.generated_at),
    updatedAt: toIso(row.updated_at)
  };
}

function normalizeStrings(values = []) {
  return Array.from(new Set((Array.isArray(values) ? values : []).map((value) => String(value || "").trim()).filter(Boolean)));
}

function toIso(value) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

function toDate(value) {
  return toIso(value).slice(0, 10);
}

module.exports = { createPostgresFinancingClassificationStore };
