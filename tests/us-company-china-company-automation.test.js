"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createUsCompanyRadarAutomationService } = require("../us-company/radar-automation-service.js");

test("US automation archives Chinese companies before linking or publishing", async () => {
  let publishCalls = 0;
  let lookupCalls = 0;
  const auditEvents = [];
  const service = createUsCompanyRadarAutomationService({
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    canPublishNatively: () => true,
    findGeneratedEntryForCandidate: async () => {
      lookupCalls += 1;
      return null;
    },
    publishCandidateNatively: async () => {
      publishCalls += 1;
      return { ok: true, companyId: "must_not_publish" };
    }
  });
  const candidate = {
    id: "candidate_china",
    nameEn: "Example Robotics",
    status: "auto_publish_ready",
    isChineseCompany: true,
    chinaCompanyConfidence: 0.97,
    chinaCompanyEvidenceUrls: ["https://example.com/a", "https://example.com/b"]
  };

  const result = await service.applyAutomation([candidate], {
    autoPublishEnabled: "1",
    autoLinkEnabled: "1"
  });

  assert.equal(result.archived, 1);
  assert.equal(result.published, 0);
  assert.equal(result.linked, 0);
  assert.equal(result.candidates[0].status, "archived_china_company");
  assert.match(result.candidates[0].archiveReason, /中国公司/);
  assert.equal(lookupCalls, 0);
  assert.equal(publishCalls, 0);
  assert.equal(auditEvents[1].type, "us_company.radar.china_company_archived");
  assert.deepEqual(auditEvents[1].detail.candidateIds, ["candidate_china"]);
});

test("US automation keeps other overseas companies eligible", async () => {
  let publishCalls = 0;
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    findGeneratedEntryForCandidate: async () => null,
    publishCandidateNatively: async () => {
      publishCalls += 1;
      return { ok: true, companyId: "us_overseas_1" };
    }
  });
  const candidate = {
    id: "candidate_israel",
    nameEn: "Tel Aviv AI",
    status: "auto_publish_ready",
    isChineseCompany: false,
    headquartersText: "Tel Aviv, Israel"
  };

  const result = await service.applyAutomation([candidate], { autoPublishEnabled: "1" });

  assert.equal(result.archived, 0);
  assert.equal(result.published, 1);
  assert.equal(result.candidates[0].status, "published_new");
  assert.equal(publishCalls, 1);
});

test("US automation updates a high-confidence existing company instead of creating a duplicate", async () => {
  let updateCalls = 0;
  let publishCalls = 0;
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    updateExistingCompanyFromCandidate: async () => {
      updateCalls += 1;
      return { ok: true, updated: true, companyId: "us_acme" };
    },
    publishCandidateNatively: async () => {
      publishCalls += 1;
      return { ok: true, companyId: "duplicate" };
    }
  });
  const result = await service.applyAutomation([{
    id: "candidate_acme",
    nameEn: "Acme AI",
    status: "auto_publish_ready",
    linkedEntryId: "us_acme",
    matchStatus: "linked_existing_candidate",
    matchConfidence: 0.98
  }], { autoPublishEnabled: "1", autoLinkMinConfidence: "0.9" });

  assert.equal(result.linked, 1);
  assert.equal(result.updatedExisting, 1);
  assert.equal(result.created, 0);
  assert.equal(result.candidates[0].status, "linked_existing");
  assert.equal(result.candidates[0].existingCompanyUpdateStatus, "completed");
  assert.equal(updateCalls, 1);
  assert.equal(publishCalls, 0);
});

test("US automation updates an existing company found during final duplicate lookup", async () => {
  let linkedId = "";
  let publishCalls = 0;
  const existingUpdatedAt = "2026-08-05T12:00:00.000Z";
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    findGeneratedEntryForCandidate: async () => ({ id: "us_acme", title: "Acme AI", updatedAt: existingUpdatedAt }),
    updateExistingCompanyFromCandidate: async (candidate) => {
      linkedId = candidate.linkedEntryId;
      return { ok: true, updated: true, companyId: "us_acme" };
    },
    publishCandidateNatively: async () => {
      publishCalls += 1;
      return { ok: true, companyId: "duplicate" };
    }
  });
  const result = await service.applyAutomation([{
    id: "candidate_acme",
    nameEn: "Acme AI",
    status: "auto_publish_ready"
  }], { autoPublishEnabled: "1" });

  assert.equal(result.published, 1);
  assert.equal(result.created, 0);
  assert.equal(result.reusedExisting, 1);
  assert.equal(result.updatedExisting, 1);
  assert.equal(linkedId, "us_acme");
  assert.equal(publishCalls, 0);
  assert.equal(result.candidates[0].ingestCompletedAt, existingUpdatedAt);
});

test("US automation confirms a configured existing-company link without publishing", async () => {
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true
  });
  const result = await service.applyAutomation([{
    id: "candidate_link_only",
    nameEn: "Link Only AI",
    status: "enriched",
    linkedEntryId: "us_link_only",
    matchStatus: "linked_existing_candidate",
    matchConfidence: 0.96
  }], {
    autoLinkEnabled: "1",
    autoPublishEnabled: "0",
    autoLinkMinConfidence: "0.9"
  });

  assert.equal(result.linked, 1);
  assert.equal(result.published, 0);
  assert.equal(result.candidates[0].status, "linked_existing");
  assert.equal(result.candidates[0].matchStatus, "linked_existing");
});

test("US automation retains a retryable failure when an existing-company update fails", async () => {
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    updateExistingCompanyFromCandidate: async () => ({ ok: false })
  });
  const result = await service.applyAutomation([{
    id: "candidate_update_failure",
    nameEn: "Update Failure AI",
    status: "auto_publish_ready",
    linkedEntryId: "us_update_failure",
    matchStatus: "linked_existing_candidate",
    matchConfidence: 0.97
  }], {
    autoPublishEnabled: "1",
    autoLinkMinConfidence: "0.9"
  });

  assert.equal(result.linked, 0);
  assert.equal(result.candidates[0].status, "auto_publish_ready");
  assert.equal(result.candidates[0].existingCompanyUpdateStatus, "failed");
  assert.match(result.candidates[0].existingCompanyUpdateError, /已有海外公司融资更新失败/);
});

test("US automation preserves a publish failure for automatic retry", async () => {
  const logs = [];
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    findGeneratedEntryForCandidate: async () => null,
    publishCandidateNatively: async () => {
      throw new Error("native store unavailable");
    },
    log: (message) => logs.push(message)
  });
  const result = await service.applyAutomation([{
    id: "candidate_publish_failure",
    nameEn: "Publish Failure AI",
    status: "auto_publish_ready"
  }], { autoPublishEnabled: "1" });

  assert.equal(result.published, 0);
  assert.equal(result.candidates[0].status, "auto_publish_ready");
  assert.equal(result.candidates[0].ingestStatus, "failed");
  assert.match(result.candidates[0].ingestError, /native store unavailable/);
  assert.equal(result.candidates[0].ingestAttempts, 1);
  assert.equal(Boolean(result.candidates[0].ingestNextRetryAt), true);
  assert.equal(result.candidates[0].publishCheckpoint.status, "failed");
  assert.equal(logs.some((message) => message.includes("automation-publish-error")), true);
});

test("US automation treats an empty run as an unchanged no-op", async () => {
  const service = createUsCompanyRadarAutomationService();
  const result = await service.applyAutomation();

  assert.deepEqual(result.candidates, []);
  assert.equal(result.changed, false);
  assert.equal(result.linked, 0);
  assert.equal(result.published, 0);
});

test("US automation preserves the previous update timestamp when no new facts are written", async () => {
  const previousUpdatedAt = "2026-08-01T00:00:00.000Z";
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    updateExistingCompanyFromCandidate: async () => ({ ok: true, updated: false })
  });
  const result = await service.applyAutomation([{
    id: "candidate_existing_unchanged",
    companyName: "Existing Unchanged AI",
    status: "auto_publish_ready",
    linkedEntryId: "us_existing_unchanged",
    matchStatus: "linked_existing_candidate",
    matchConfidence: 0.97,
    existingCompanyUpdatedAt: previousUpdatedAt
  }], { autoPublishEnabled: "1" });

  assert.equal(result.linked, 1);
  assert.equal(result.updatedExisting, 0);
  assert.equal(result.candidates[0].existingCompanyUpdatedAt, previousUpdatedAt);
});

test("US automation normalizes non-Error publish failures", async () => {
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    findGeneratedEntryForCandidate: async () => null,
    publishCandidateNatively: async () => {
      throw "native publish rejected";
    }
  });
  const result = await service.applyAutomation([{
    id: "candidate_string_failure",
    companyName: "String Failure AI",
    status: "auto_publish_ready"
  }], { autoPublishEnabled: "1" });

  assert.equal(result.published, 0);
  assert.equal(result.candidates[0].ingestStatus, "failed");
  assert.equal(result.candidates[0].ingestError, "native publish rejected");
});

test("US automation skips malformed candidates and unavailable native publishing", async () => {
  let publishCalls = 0;
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => false,
    publishCandidateNatively: async () => {
      publishCalls += 1;
      return { ok: true, companyId: "must_not_publish" };
    }
  });
  const result = await service.applyAutomation([{}, {
    id: "candidate_native_unavailable",
    status: "auto_publish_ready"
  }], { autoPublishEnabled: "1" });

  assert.equal(result.published, 0);
  assert.equal(publishCalls, 0);
  assert.equal(result.candidates[1].status, "auto_publish_ready");
});

test("US automation preserves duplicate-update failures for retry", async () => {
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    findGeneratedEntryForCandidate: async () => ({ id: "us_duplicate" }),
    updateExistingCompanyFromCandidate: async () => ({ ok: false, error: "duplicate sync failed" })
  });
  const result = await service.applyAutomation([{
    id: "candidate_duplicate_failure",
    companyName: "Duplicate Failure AI",
    status: "auto_publish_ready"
  }], { autoPublishEnabled: "1" });

  assert.equal(result.published, 0);
  assert.equal(result.candidates[0].ingestStatus, "failed");
  assert.equal(result.candidates[0].ingestError, "duplicate sync failed");
});

test("US automation normalizes non-Error existing-company update failures", async () => {
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    updateExistingCompanyFromCandidate: async () => {
      throw "existing update rejected";
    }
  });
  const result = await service.applyAutomation([{
    id: "candidate_existing_string_failure",
    status: "auto_publish_ready",
    linkedEntryId: "us_existing_string_failure",
    matchStatus: "linked_existing_candidate",
    matchConfidence: 0.99
  }], { autoPublishEnabled: "1" });

  assert.equal(result.linked, 0);
  assert.equal(result.candidates[0].existingCompanyUpdateStatus, "failed");
  assert.equal(result.candidates[0].existingCompanyUpdateError, "existing update rejected");
});

test("US automation archives a verified non-financing event without classifying it as Chinese", async () => {
  const auditEvents = [];
  const service = createUsCompanyRadarAutomationService({
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail })
  });
  const result = await service.applyAutomation([{
    id: "candidate_wrong_event",
    companyName: "Contract AI",
    status: "enriched",
    sourceCorrection: {
      diagnosis: "wrong_event",
      confidence: 0.95,
      evidenceUrls: ["https://example.com/compute-contract"],
      eventFingerprint: {},
      terminalAction: "archive_invalid"
    }
  }]);

  assert.equal(result.archived, 1);
  assert.equal(result.candidates[0].status, "archived_low_confidence");
  assert.equal(auditEvents.some((event) => event.type === "us_company.radar.china_company_archived"), false);
});

test("US automation blocks candidates with conflicting company associations", async () => {
  let publishCalls = 0;
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    publishCandidateNatively: async () => {
      publishCalls += 1;
      return { ok: true, companyId: "must_not_publish" };
    }
  });

  const result = await service.applyAutomation([{
    id: "mixed",
    nameEn: "Simile",
    status: "auto_publish_ready",
    linkedEntryId: "us_antares",
    linkedEntryTitle: "Antares",
    publishedUsCompanyId: "us_simile",
    publishedEntryTitle: "Simile",
    sourceUrls: ["https://example.com/roundup"]
  }], { autoPublishEnabled: "1", autoLinkEnabled: "1" });

  assert.equal(result.published, 0);
  assert.equal(result.linked, 0);
  assert.equal(publishCalls, 0);
  assert.equal(result.candidates[0].status, "entity_review_required");
  assert.equal(result.candidates[0].entityIdentityConflict.code, "conflicting_company_ids");
});

test("US automation persists the running checkpoint before native publication", async () => {
  const events = [];
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    persistCandidatePublishCheckpoint: async (candidate, options) => {
      events.push(["checkpoint", candidate.ingestStatus, options.expectedRevision]);
      return { ok: true, candidate: { ...candidate, workflowRevision: options.expectedRevision + 1 } };
    },
    publishCandidateNatively: async (candidate) => {
      events.push(["publish", candidate.publishCheckpoint.status, candidate.workflowRevision]);
      return { ok: true, companyId: "us_checkpoint" };
    }
  });

  const result = await service.applyAutomation([{
    id: "candidate_checkpoint",
    nameEn: "Checkpoint AI",
    status: "auto_publish_ready",
    workflowRevision: 3
  }], { autoPublishEnabled: "1", maxPublishAttempts: "2" });

  assert.deepEqual(events, [
    ["checkpoint", "running", 3],
    ["publish", "running", 4],
    ["checkpoint", "completed", 4]
  ]);
  assert.equal(result.candidates[0].workflowRevision, 5);
  assert.equal(result.candidates[0].publishCheckpoint.status, "completed");
});

test("US automation does not publish when the running checkpoint cannot be persisted", async () => {
  let publishCalls = 0;
  const service = createUsCompanyRadarAutomationService({
    canPublishNatively: () => true,
    persistCandidatePublishCheckpoint: async () => ({ ok: false, error: "revision conflict" }),
    publishCandidateNatively: async () => {
      publishCalls += 1;
      return { ok: true, companyId: "must_not_publish" };
    }
  });

  const candidate = { id: "candidate_conflict", nameEn: "Conflict AI", status: "auto_publish_ready" };
  const result = await service.applyAutomation([candidate], { autoPublishEnabled: "1" });

  assert.equal(publishCalls, 0);
  assert.equal(result.candidates[0].ingestStatus, undefined);
});
