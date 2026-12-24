"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { normalizeCompanyFieldGroupResult } = require("../shared-ai/company-field-group-result.js");
const {
  collectFieldEvidence,
  progressiveCompanyFields
} = require("../company/ai/company-profile-prompt-service.js");

test("company field group result accepts wrapped and legacy direct single-field responses", () => {
  const group = { fields: [{ name: "本轮融资" }] };
  const wrapped = normalizeCompanyFieldGroupResult({
    本轮融资: { text: "C轮", formatted: { events: [{ round: "C轮" }] } }
  }, group);
  const direct = normalizeCompanyFieldGroupResult({
    text: "C轮",
    formatted: { events: [{ round: "C轮" }] }
  }, group);

  assert.deepEqual(direct, wrapped);
});

test("company field group result rejects an unrecognized non-empty single-field response", () => {
  assert.throws(
    () => normalizeCompanyFieldGroupResult({ data: { text: "C轮" } }, { fields: [{ name: "本轮融资" }] }),
    /缺少同名顶层键/
  );
});

test("company profile prompt extracts English financing evidence", () => {
  const field = progressiveCompanyFields().find((item) => item.name === "融资历史");
  const evidence = collectFieldEvidence(
    "Chai raised $70M in a Series A led by Menlo Ventures and later secured $400M in funding.",
    field.evidenceKeywords
  );

  assert.match(evidence, /Series A/);
  assert.match(evidence, /\$400M/);
});
