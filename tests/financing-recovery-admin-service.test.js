const test = require("node:test");
const assert = require("node:assert/strict");
const { createFinancingRecoveryAdminService } = require("../radar-company/financing-recovery-admin-service.js");

test("recovery retry validates identity and version before any mutation", async () => {
  const service = createFinancingRecoveryAdminService({ store: {
    isEnabled: () => true, retryRadarJobRecovery: async () => assert.fail("must not mutate")
  } });
  for (const payload of [{}, { taskId: "id" }, { taskId: "id", expectedRevision: -1 }, { taskId: "id", expectedRevision: null }]) {
    assert.equal((await service.retry(payload)).code, "INVALID_RECOVERY_REQUEST");
  }
});

test("successful explicit retry returns status and audit without touching content budgets", async () => {
  const writes = [];
  const audits = [];
  const service = createFinancingRecoveryAdminService({
    store: { isEnabled: () => true, retryRadarJobRecovery: async payload => { writes.push(payload); return { ok: true }; } },
    audit: { record: async (...args) => audits.push(args) },
    getStatus: async () => ({ recoveries: { records: [] }, candidates: [] })
  });
  const result = await service.retry({ taskId: "id", expectedRevision: 8, actor: "operator" });
  assert.equal(result.ok, true);
  assert.deepEqual(writes, [{ taskId: "id", expectedRevision: 8, actor: "operator" }]);
  assert.equal(audits[0][0], "financing.radar.recovery.retry");
});

test("stale retry fails without claiming success or calling status", async () => {
  const service = createFinancingRecoveryAdminService({
    store: { isEnabled: () => true, retryRadarJobRecovery: async () => ({ ok: false, code: "RECOVERY_CONFLICT" }) },
    getStatus: async () => assert.fail("must not claim success")
  });
  assert.equal((await service.retry({ taskId: "id", expectedRevision: 1 })).code, "RECOVERY_CONFLICT");
});
