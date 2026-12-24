"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createMaintenanceEvidenceProjectionService
} = require("../operations/maintenance-evidence-projection-service.js");

test("maintenance evidence projects versions, lint repairs, gaps and integrity audits", async () => {
  const service = createMaintenanceEvidenceProjectionService({
    repository: {
      readMaintenanceEvidenceInputs: async () => ({
        versions: [{
          id: "v1",
          entry_id: "entry_1",
          version_no: 1,
          snapshot: { title: "测试公司", sourceIds: ["s1"] },
          diff: { summary: "初始版本", changedFields: ["initial"] },
          reason: "首次发布",
          actor: "auto",
          source: "ingest",
          created_at: "2026-08-01T00:00:00.000Z"
        }],
        executions: [{
          id: "exec_1",
          target_id: "entry_1",
          status: "succeeded",
          finished_at: "2026-08-01T01:00:00.000Z",
          data: {
            candidateKind: "rebuild_citations",
            candidateLabel: "重建引用",
            actor: "wiki.lint",
            effects: [{ field: "citations" }]
          }
        }],
        knowledgeGaps: [{
          id: "gap_1",
          entry_id: "entry_1",
          status: "resolved",
          question: "CEO 是谁？",
          missing_evidence: ["姓名"],
          updated_at: "2026-08-01T02:00:00.000Z"
        }],
        integrityAudits: [{
          id: "audit_1",
          event_type: "entry.write_integrity.blocked",
          event_at: "2026-08-01T03:00:00.000Z",
          detail: { entryId: "entry_1", title: "测试公司", report: { regression: { blocking: true } } }
        }]
      })
    }
  });

  const result = await service.listEvidence({ entryId: "entry_1" });

  assert.equal(result.ok, true);
  assert.deepEqual(result.events.map((event) => event.type), [
    "maintenance_blocked",
    "knowledge_gap_closed",
    "citation_repaired",
    "entry_created"
  ]);
  assert.equal(result.events[2].fields[0], "citations");
  assert.deepEqual(result.events[3].sourceIds, ["s1"]);
});

test("maintenance evidence is a read-only projection and fails explicitly without a repository", async () => {
  const result = await createMaintenanceEvidenceProjectionService().listEvidence();
  assert.equal(result.ok, false);
  assert.deepEqual(result.events, []);
});
