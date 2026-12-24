"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createProspectusIdFromJobId,
  resolveProspectusJobPayload
} = require("../industry-prospectus/prospectus-job-identity-service.js");

test("prospectus jobs derive a stable domain id from the persisted job id", () => {
  const first = resolveProspectusJobPayload("job_prospectus_1", { companyName: "星辰天合" });
  const resumed = resolveProspectusJobPayload("job_prospectus_1", { companyName: "星辰天合" });

  assert.equal(first.prospectusId, resumed.prospectusId);
  assert.equal(first.prospectusId, createProspectusIdFromJobId("job_prospectus_1"));
  assert.match(first.prospectusId, /^prospectus_job_[a-f0-9]{24}$/u);
  assert.notEqual(first.prospectusId, createProspectusIdFromJobId("job_prospectus_2"));
});

test("an explicit prospectus id remains authoritative", () => {
  const payload = resolveProspectusJobPayload("job_prospectus_1", { prospectusId: "prospectus_existing" });
  assert.equal(payload.prospectusId, "prospectus_existing");
});
