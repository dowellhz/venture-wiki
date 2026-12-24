"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readSemanticReviewFindings, writeSemanticReviewFindings } = require("../storage/postgres/quality/postgres-semantic-review-findings.js");
const finding = { id: "f", targetType: "entry", targetId: "e", status: "open", category: "thin_ceo_profile", detail: { remediationApplied: { requiresReaudit: true } } };
test("semantic finding reads lock authoritative rows and reject inconsistent or oversized scope", async () => {
  const client = { query: async (sql, args) => {
    assert.match(sql, /FOR UPDATE/); assert.match(sql, /LIMIT 51/); assert.deepEqual(args, ["e"]);
    return { rows: [{ id: "f", data: finding }] };
  } };
  assert.deepEqual(await readSemanticReviewFindings(client, "e", { lock: true }), [finding]);
  for (const rows of [[{ id: "other", data: finding }], [{ id: "f", data: { ...finding, status: "resolved" } }], Array(51).fill({ id: "f", data: finding })]) {
    await assert.rejects(readSemanticReviewFindings({ query: async () => ({ rows }) }, "e"), /语义复检/);
  }
});
test("semantic finding write requires a real affected row", async () => {
  await assert.rejects(writeSemanticReviewFindings({ query: async () => ({ rows: [] }) }, [finding]), /未确认/);
});
