"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createServerManualEvidenceRuntime } = require("../server/server-manual-evidence-runtime.js");
test("manual evidence runtime rejects missing durable capabilities without executing the operation", async () => {
  const runtime = createServerManualEvidenceRuntime({ isEnabled: () => false });
  const result = await runtime.run("c", () => assert.fail("unowned operation"));
  assert.equal(result.code, "RADAR_MANUAL_EVIDENCE_UNAVAILABLE");
});
