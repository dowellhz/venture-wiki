"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanyProfileRecoveryPolicy,
  resolveCompanyProfileRequestPolicy
} = require("../company/ai/company-profile-model-policy.js");

test("company profile request policy disables first-pass retries and uses bounded defaults", () => {
  assert.deepEqual(resolveCompanyProfileRequestPolicy("field"), {
    maxAttempts: 1,
    timeoutMs: 30000
  });
  assert.deepEqual(resolveCompanyProfileRequestPolicy("field_group"), {
    maxAttempts: 1,
    timeoutMs: 45000
  });
  assert.deepEqual(resolveCompanyProfileRequestPolicy("field_group", () => "1234"), {
    maxAttempts: 1,
    timeoutMs: 1234
  });
});

test("company profile recovery policy only falls back critical fields after a group timeout", () => {
  const policy = createCompanyProfileRecoveryPolicy();
  const fields = [
    { name: "核心业务" },
    { name: "CEO" },
    { name: "融资历史" }
  ];

  assert.deepEqual(
    policy.selectGroupFallbackFields(fields, Object.assign(new Error("timeout"), { code: "MODEL_REQUEST_TIMEOUT" })),
    [fields[1], fields[2]]
  );
  assert.deepEqual(policy.selectGroupFallbackFields(fields, new Error("HTTP 500")), fields);
});

test("company profile recovery policy falls back every explicitly targeted field after a group timeout", () => {
  const policy = createCompanyProfileRecoveryPolicy();
  const fields = [{ name: "经营进展" }, { name: "产品与服务" }];

  assert.deepEqual(
    policy.selectGroupFallbackFields(
      fields,
      Object.assign(new Error("timeout"), { code: "MODEL_REQUEST_TIMEOUT" }),
      { targeted: true }
    ),
    fields
  );
  assert.equal(policy.shouldRepairValidation({
    field: fields[0],
    validation: { action: "retry" },
    targeted: true
  }), true);
});

test("company profile recovery policy opens after consecutive timeouts and resets after success", () => {
  const policy = createCompanyProfileRecoveryPolicy({ maxConsecutiveTimeouts: 3 });
  const timeout = Object.assign(new Error("request timeout"), { code: "MODEL_REQUEST_TIMEOUT" });

  assert.equal(policy.recordFailure(timeout).open, false);
  assert.equal(policy.recordFailure(timeout).open, false);
  assert.equal(policy.snapshot().status, "degraded");
  policy.recordSuccess();
  assert.equal(policy.recordFailure(timeout).consecutiveTimeouts, 1);
  assert.equal(policy.recordFailure(timeout).open, false);
  const opened = policy.recordFailure(timeout);
  assert.equal(opened.open, true);
  assert.equal(opened.opened, true);
  assert.equal(opened.timeoutFailures, 5);
  assert.equal(opened.status, "incomplete");
  assert.equal(policy.canAttempt(), false);
});

test("company profile recovery keeps isolated timeouts observable without forcing a full rerun", () => {
  const policy = createCompanyProfileRecoveryPolicy();
  const timeout = Object.assign(new Error("request timeout"), { code: "MODEL_REQUEST_TIMEOUT" });

  const degraded = policy.recordFailure(timeout);

  assert.equal(degraded.status, "degraded");
  assert.equal(degraded.timeoutFailures, 1);
  assert.equal(degraded.open, false);
  assert.equal(policy.canAttempt(), true);
});

test("company profile validation repair is limited to critical fact fields", () => {
  const policy = createCompanyProfileRecoveryPolicy();
  const validation = { action: "retry" };

  assert.equal(policy.shouldRepairValidation({ field: { name: "CEO" }, validation }), true);
  assert.equal(policy.shouldRepairValidation({ field: { name: "本轮融资" }, validation }), true);
  assert.equal(policy.shouldRepairValidation({ field: { name: "财务与经营数据" }, validation }), false);
  assert.equal(policy.shouldRepairValidation({ field: { name: "核心业务" }, validation }), false);
});

test("company profile recovery opens immediately when the total generation budget is exhausted", () => {
  const policy = createCompanyProfileRecoveryPolicy();
  const exhausted = Object.assign(new Error("budget exhausted"), {
    code: "OPERATION_TIME_BUDGET_EXCEEDED"
  });

  const state = policy.recordFailure(exhausted);
  assert.equal(state.open, true);
  assert.equal(state.opened, true);
  assert.equal(state.budgetExceeded, true);
  assert.equal(state.status, "incomplete");
  assert.deepEqual(policy.selectGroupFallbackFields([{ name: "CEO" }], exhausted), []);
});
