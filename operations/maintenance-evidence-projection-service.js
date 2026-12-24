"use strict";

const { Result } = require("../shared/result.js");

const RELATION_CANDIDATE_KINDS = new Set([
  "rebuild_authoritative_relations",
  "add_content_connection",
  "repair_content_relations"
]);

function createMaintenanceEvidenceProjectionService({ repository } = {}) {
  async function listEvidence({ entryId = "", limit = 100 } = {}) {
    if (!repository?.readMaintenanceEvidenceInputs) {
      return Result.fail("Maintenance evidence repository unavailable", { events: [] });
    }
    const boundedLimit = Math.max(1, Math.min(200, Number(limit || 100)));
    const input = await repository.readMaintenanceEvidenceInputs({ entryId, limit: boundedLimit });
    const events = [
      ...(input.versions || []).map(projectVersionEvent),
      ...(input.executions || []).map(projectLintExecutionEvent),
      ...(input.knowledgeGaps || []).map(projectKnowledgeGapEvent),
      ...(input.integrityAudits || []).map(projectIntegrityAuditEvent)
    ]
      .filter(Boolean)
      .sort(compareMaintenanceEvents)
      .slice(0, boundedLimit);
    return Result.ok({ events, entryId: String(entryId || ""), total: events.length, limit: boundedLimit });
  }

  return { listEvidence };
}

function projectVersionEvent(row = {}) {
  const diff = objectValue(row.diff);
  const snapshot = objectValue(row.snapshot);
  const versionNo = Number(row.version_no || 0);
  const corrected = versionNo > 1 && /修复|修正|纠正|更正|恢复|restore|correct/i.test(String(row.reason || ""));
  return {
    id: `version:${row.id || ""}`,
    type: versionNo <= 1 ? "entry_created" : (corrected ? "fact_corrected" : "entry_refreshed"),
    entryId: row.entry_id || "",
    title: snapshot.title || "",
    at: iso(row.created_at),
    actor: row.actor || "",
    source: row.source || "entry_version",
    status: diff.regressionBlocking ? "blocked" : "succeeded",
    summary: row.reason || diff.summary || (versionNo <= 1 ? "条目创建" : "条目更新"),
    version: { id: row.id || "", number: versionNo },
    fields: collectDiffFields(diff),
    sourceIds: stringArray(snapshot.sourceIds),
    evidence: {
      regressionSignals: arrayValue(diff.regressionSignals),
      regressionBlocking: Boolean(diff.regressionBlocking)
    }
  };
}

function projectLintExecutionEvent(row = {}) {
  const execution = objectValue(row.data);
  const kind = execution.candidateKind || "";
  const type = kind === "rebuild_citations"
    ? "citation_repaired"
    : (RELATION_CANDIDATE_KINDS.has(kind) ? "relation_connected" : "fact_corrected");
  return {
    id: `lint:${row.id || execution.id || ""}`,
    type,
    entryId: row.target_id || execution.targetId || "",
    title: execution.title || "",
    at: iso(row.finished_at || execution.finishedAt || row.started_at || execution.startedAt),
    actor: execution.actor || "wiki.lint",
    source: "wiki_lint",
    status: normalizeStatus(row.status || execution.status),
    summary: execution.candidateLabel || execution.title || kind || "Wiki Lint 维护",
    fields: collectEffectFields(execution.effects),
    sourceIds: [],
    evidence: {
      findingId: execution.findingId || "",
      candidateId: execution.candidateId || "",
      candidateKind: kind,
      effects: arrayValue(execution.effects),
      bytesWritten: Number(execution.bytesWritten || 0),
      error: execution.error || ""
    }
  };
}

function projectKnowledgeGapEvent(row = {}) {
  const resolved = row.status === "resolved";
  return {
    id: `knowledge-gap:${row.id || ""}`,
    type: resolved ? "knowledge_gap_closed" : "knowledge_gap_opened",
    entryId: row.entry_id || "",
    title: "",
    at: iso(row.updated_at || row.last_seen_at || row.created_at),
    actor: "QA知识缺口",
    source: "qa_knowledge_gap",
    status: resolved ? "succeeded" : normalizeStatus(row.status),
    summary: row.question || "问答证据缺口",
    fields: arrayValue(row.missing_evidence),
    sourceIds: [],
    evidence: {
      fingerprint: row.fingerprint || "",
      intents: arrayValue(row.intents),
      evidenceRequirements: arrayValue(row.evidence_requirements),
      missingEvidence: arrayValue(row.missing_evidence),
      occurrences: Number(row.occurrences || 0),
      nextAction: row.next_action || "",
      escalationLevel: row.escalation_level || "none"
    }
  };
}

function projectIntegrityAuditEvent(row = {}) {
  const detail = objectValue(row.detail);
  const report = objectValue(detail.report);
  const repairs = arrayValue(report.repairs);
  const citationRepair = repairs.some((item) => item?.kind === "rebuild_citations");
  const blocked = String(row.event_type || "").endsWith(".blocked");
  return {
    id: `integrity:${row.id || ""}`,
    type: citationRepair ? "citation_repaired" : (blocked ? "maintenance_blocked" : "fact_corrected"),
    entryId: detail.entryId || "",
    title: detail.title || "",
    at: iso(row.event_at || detail.checkedAt),
    actor: detail.actor || "entry.write_integrity",
    source: "write_integrity",
    status: blocked ? "blocked" : "succeeded",
    summary: blocked ? "写入完整性门禁阻断" : (report.repaired ? "写入前自动修复" : "写入完整性检查通过"),
    fields: repairs.map((item) => item?.field).filter(Boolean),
    sourceIds: [],
    evidence: {
      repairs,
      warnings: arrayValue(report.warnings),
      regression: objectValue(report.regression),
      citation: objectValue(report.citation)
    }
  };
}

function collectDiffFields(diff = {}) {
  return Array.from(new Set([
    ...stringArray(diff.changedFields),
    ...arrayValue(diff.details).flatMap((item) => [item?.field, ...(item?.changed || [])])
  ].filter(Boolean)));
}

function collectEffectFields(effects = []) {
  return Array.from(new Set(arrayValue(effects).flatMap((effect) => [
    effect?.field,
    effect?.path,
    ...(effect?.fields || [])
  ]).filter(Boolean)));
}

function normalizeStatus(value) {
  const status = String(value || "").toLowerCase();
  if (["succeeded", "success", "resolved", "fetched", "published"].includes(status)) return "succeeded";
  if (["failed", "blocked", "exhausted"].includes(status)) return "blocked";
  if (["open", "pending", "retryable", "researching", "evidence_pending"].includes(status)) return "pending";
  return status || "unknown";
}

function compareMaintenanceEvents(left, right) {
  return String(right.at || "").localeCompare(String(left.at || ""))
    || String(right.id || "").localeCompare(String(left.id || ""));
}

function objectValue(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function arrayValue(value) {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function stringArray(value) {
  return arrayValue(value).map((item) => String(item || "")).filter(Boolean);
}

function iso(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : "";
}

module.exports = {
  createMaintenanceEvidenceProjectionService,
  projectIntegrityAuditEvent,
  projectKnowledgeGapEvent,
  projectLintExecutionEvent,
  projectVersionEvent
};
