"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyRuntimeProfileService } = require("../us-company/profile-runtime-composition.js");
const { buildAiEnhancedCompany } = require("../us-company/profile-rebuild-ai.js");

test("runtime composition injects the model and business rebuild refuses hidden model creation", async () => {
  await assert.rejects(buildAiEnhancedCompany({}, [], [], { ai: true }), /must be injected/);
  let calls = 0;
  const service = createUsCompanyRuntimeProfileService({
    aiProfileService: { generateUsCompanyProfile: async () => { calls += 1; return { summary: "generated" }; } },
    getConfigValue: () => "", readModelConfig: () => ({ model: "test" })
  });
  const company = await service.enhanceCandidateProfile({ id: "c1", title: "Acme" }, { context: {} });
  assert.equal(company.summary, "generated");
  assert.equal(calls, 1);
});
