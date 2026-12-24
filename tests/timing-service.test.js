const test = require("node:test");
const assert = require("node:assert/strict");
const { timeOperation } = require("../shared/timing-service.js");

test("timeOperation collects timings without appending audit by default", async () => {
  const audit = [];
  const context = { jobId: "job_1", timings: [] };
  const result = await timeOperation({
    appendAuditEvent: async (eventType, detail) => audit.push({ eventType, detail }),
    eventType: "test.timing",
    operation: "step",
    label: "Step",
    context,
    meta: { companyName: "测试公司" },
    run: async () => "ok"
  });

  assert.equal(result, "ok");
  assert.equal(audit.length, 0);
  assert.equal(context.timings.length, 1);
  assert.equal(context.timings[0].eventType, "test.timing");
  assert.equal(context.timings[0].operation, "step");
  assert.equal(context.timings[0].companyName, "测试公司");
});

test("timeOperation appends audit when explicitly enabled", async () => {
  const audit = [];
  const context = { jobId: "job_1", recordTimingAudit: true };
  await timeOperation({
    appendAuditEvent: async (eventType, detail) => audit.push({ eventType, detail }),
    eventType: "test.timing",
    operation: "step",
    context,
    run: async () => "ok"
  });

  assert.equal(audit.length, 1);
  assert.equal(audit[0].eventType, "test.timing");
  assert.equal(audit[0].detail.status, "success");
});
