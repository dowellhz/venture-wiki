"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { tmpdir } = require("node:os");
const path = require("node:path");
const {
  FAULT,
  parseTarget,
  verifyWeeklyFinancingModelRecoveryProcess
} = require("../scripts/verification/weekly-financing-model-recovery-process.cjs");

test("weekly financing model recovery accepts only disposable local targets", () => {
  const target = path.join(tmpdir(), "weekly-financing-model-recovery-fixture");
  const parsed = parseTarget([target, FAULT]);
  assert.equal(parsed.fault, FAULT);
  assert.match(parsed.rootDir, /weekly-financing-model-recovery-fixture$/);
  for (const args of [
    [path.join(tmpdir(), "unrelated"), FAULT],
    [target, "unknown"],
    [target]
  ]) assert.throws(() => parseTarget(args), /Invalid disposable/);
});

test("weekly financing audit survives SIGKILL and cold restart without another model request", async () => {
  const result = await verifyWeeklyFinancingModelRecoveryProcess();
  assert.equal(result.first.models, 1);
  assert.equal(result.restored.models, 0);
});
