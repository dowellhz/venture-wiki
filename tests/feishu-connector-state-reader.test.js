const assert = require("node:assert/strict");
const test = require("node:test");
const { createFeishuConnectorStateReader } = require("../storage/local/feishu-connector-state-reader.js");

test("Feishu connector state reader returns the registered scope projection", async () => {
  const auditEvents = [];
  const reader = createFeishuConnectorStateReader({
    readState: async () => ({
      entries: [{ id: "entry_1" }],
      drafts: [{ id: "draft_1" }],
      sources: [{ id: "source_1" }],
      users: [{ id: "user_1" }],
      financingRadar: { candidates: [{ id: "candidate_1" }] }
    }),
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail })
  });

  const state = await reader.readConnectorState("feishu.company_intro.lookup", { companyName: "测试公司" });

  assert.deepEqual(state.entries.map((entry) => entry.id), ["entry_1"]);
  assert.deepEqual(state.drafts.map((draft) => draft.id), ["draft_1"]);
  assert.deepEqual(Object.keys(state).sort(), ["drafts", "entries"]);
  assert.equal(auditEvents[0].type, "feishu.local_state_projection_read");
  assert.equal(auditEvents[0].detail.scope, "feishu.company_intro.lookup");
  assert.deepEqual(auditEvents[0].detail.fields, ["entries", "drafts"]);
  assert.equal(auditEvents[0].detail.companyName, "测试公司");
});

test("Feishu connector state reader rejects unregistered scopes", async () => {
  const reader = createFeishuConnectorStateReader({ readState: async () => ({}) });
  await assert.rejects(
    () => reader.readConnectorState("feishu.unregistered"),
    /unsupported feishu local state projection scope/i
  );
});
