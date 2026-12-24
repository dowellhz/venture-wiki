"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createProspectusJobIdFromPayload,
  resolveProspectusDocumentIdentity
} = require("../industry-prospectus/prospectus-job-identity-service.js");

test("prospectus job identity is stable for identical PDF content", () => {
  const first = createProspectusJobIdFromPayload({ dataBase64: Buffer.from("same-pdf").toString("base64") }, "fallback_1");
  const second = createProspectusJobIdFromPayload({ dataBase64: Buffer.from("same-pdf").toString("base64") }, "fallback_2");

  assert.equal(first, second);
  assert.match(first, /^job_prospectus_document_[a-f0-9]{24}$/u);
});

test("prospectus URL identity removes tracking parameters and fragments", () => {
  const first = resolveProspectusDocumentIdentity({
    url: "https://EXAMPLE.com/filing.pdf?utm_source=mail&version=1#page=2"
  });
  const second = resolveProspectusDocumentIdentity({
    url: "https://example.com/filing.pdf?version=1"
  });

  assert.equal(first, second);
});

test("prospectus job identity keeps fallback when no strong document identity exists", () => {
  assert.equal(createProspectusJobIdFromPayload({ companyName: "示例公司" }, "job_fallback"), "job_fallback");
});
