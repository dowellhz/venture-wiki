"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { prepareFinancingPublicationLinks } = require("../radar-company/financing-publication-link.js");
const candidate = { storageKey: "candidate", companyName: "公司", autoIngestJobId: "job", autoIngestTaskId: "task", autoIngestDraftId: "draft" };
const job = { id: "job", payload: { origin: "financing_radar", radarTask: { version: 1, candidateKey: "candidate", taskId: "task", attemptId: "job" } } };
const entry = { id: "merged", title: "最终公司" };

test("publication links final entry identity without resetting budgets or completing notifications", () => {
  const before = structuredClone(candidate);
  const result = prepareFinancingPublicationLinks({ candidates: [candidate], job, entry });
  assert.equal(result.links[0].candidateKey, "candidate");
  assert.equal(result.links[0].patch.entryId, "merged");
  assert.equal(result.links[0].patch.autoIngestEntryId, "merged");
  assert.equal(result.links[0].patch.workflow.outcome, "published");
  assert.equal(result.links[0].patch.autoIngestAttempts, undefined);
  assert.equal(result.links[0].patch.feishuNotifiedAt, undefined);
  assert.deepEqual(candidate, before);
});

test("publication refuses missing, ambiguous, replaced and suppressed radar bindings", () => {
  for (const candidates of [[], [candidate, candidate], [{ ...candidate, autoIngestJobId: "new" }],
    [{ ...candidate, autoIngestStatus: "succeeded", entryId: "different" }],
    [{ ...candidate, autoIngestTaskId: "other" }], [{ ...candidate, storageKey: "other" }],
    [{ ...candidate, workflow: { outcome: "archived" } }], [{ ...candidate, autoIngestSuppression: { blocked: true } }]]) {
    assert.equal(prepareFinancingPublicationLinks({ candidates, job, entry }).code, "RADAR_PUBLICATION_BINDING_CHANGED");
  }
});

test("retained draft approval links exact draft only and ordinary company publication remains supported", () => {
  assert.equal(prepareFinancingPublicationLinks({ candidates: [candidate], draftId: "draft", entry }).ok, true);
  assert.equal(prepareFinancingPublicationLinks({ candidates: [candidate], draftId: "old", entry }).ok, false);
  assert.deepEqual(prepareFinancingPublicationLinks({ candidates: [], entry }).links, []);
});
