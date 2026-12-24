"use strict";

const { createAuditRecorder } = require("../../shared/service-decorators.js");

const PROJECTION_FIELDS_BY_SCOPE = Object.freeze({
  "feishu.broadcast.switch_context": ["entries"],
  "feishu.child.read": ["entries", "drafts"],
  "feishu.company.local_lookup": ["entries", "drafts"],
  "feishu.company_auto_create.after_approve": ["entries"],
  "feishu.company_auto_create.after_ingest": ["entries", "drafts"],
  "feishu.company_auto_create.before": ["entries", "drafts"],
  "feishu.company_field.lookup": ["entries", "drafts"],
  "feishu.company_field.resolve": ["entries", "drafts"],
  "feishu.company_intro.lookup": ["entries", "drafts"],
  "feishu.ingest.done.lookup": ["entries"],
  "feishu.ingest.resolve_company": ["entries", "drafts"],
  "feishu.pending_material.company_lookup": ["entries", "drafts"],
  "feishu.ref.detail": ["entries", "drafts", "sources"],
  "feishu.report.search": ["entries"],
  "feishu.report.select": ["entries"],
  "feishu.report_create.after_ingest": ["entries"],
  "feishu.source_command": ["entries", "drafts", "sources"]
});

function createFeishuConnectorStateReader({
  readState,
  appendAuditEvent = async () => {}
} = {}) {
  if (!readState) throw new Error("readState is required");
  const audit = createAuditRecorder(appendAuditEvent);

  async function readConnectorState(scope, detail = {}) {
    const fields = PROJECTION_FIELDS_BY_SCOPE[scope];
    if (!fields) throw new Error(`Unsupported Feishu local state projection scope: ${scope || "<empty>"}`);
    const state = await readState();
    const projection = Object.fromEntries(fields.map((field) => [
      field,
      structuredClone(Array.isArray(state?.[field]) ? state[field] : [])
    ]));
    await audit.record("feishu.local_state_projection_read", {
      actor: "feishu-connector",
      scope,
      fields,
      ...detail
    });
    return projection;
  }

  return { readConnectorState };
}

module.exports = {
  PROJECTION_FIELDS_BY_SCOPE,
  createFeishuConnectorStateReader
};
