"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Result } = require("../shared/result.js");
const {
  createMeetingPrepPersonEvidenceReconciliationService
} = require("../meeting-prep/meeting-prep-person-evidence-reconciliation-service.js");

test("ODR sources trigger a second person search and merge authoritative evidence", async () => {
  let collected;
  const service = createMeetingPrepPersonEvidenceReconciliationService({
    personEvidenceService: {
      isEnabled: () => true,
      collect: async (context) => {
        collected = context;
        return Result.ok({
          value: {
            attempted: true,
            planningDegraded: false,
            people: [{
              name: "陈思衡",
              aliases: ["Siheng Chen"],
              institutions: ["上海交通大学"],
              identifiers: ["W_Q33RMAAAAJ"],
              sourceIds: ["official-profile"],
              authoritySourceIds: ["official-profile"],
              status: "authority_evidence_found"
            }],
            rounds: [{ stage: "initial", queries: [{ query: "\"Siheng Chen\" SJTU" }] }],
            resources: [{
              id: "official-profile",
              url: "https://soai.sjtu.edu.cn/cn/facultydetails/zzjs/sihengc",
              title: "陈思衡",
              sourceType: "person_evidence",
              excerpt: "陈思衡，上海交通大学教授。"
            }],
            claims: [],
            collectedAt: "2026-07-28T00:00:00.000Z"
          }
        });
      }
    }
  });
  const result = await service.reconcile({
    request: { companyName: "无尽前沿", attendeeNames: ["陈思衡"] },
    resourceBundle: {
      queries: [],
      resources: [],
      sources: [],
      claims: [],
      personEvidence: {
        attempted: true,
        planningDegraded: false,
        people: [{
          name: "陈思衡",
          aliases: [],
          institutions: [],
          identifiers: [],
          sourceIds: [],
          authoritySourceIds: [],
          status: "public_evidence_insufficient"
        }],
        rounds: []
      }
    }
  }, {
    sources: [{
      url: "https://soai.sjtu.edu.cn/cn/facultydetails/zzjs/sihengc",
      title: "上海交通大学人工智能学院师资"
    }]
  });

  assert.equal(result.ok, true);
  assert.equal(collected.seedPeople[0].name, "陈思衡");
  assert.equal(collected.discoveredPages[0].url.includes("sjtu.edu.cn"), true);
  assert.equal(result.value.personEvidence.people[0].status, "authority_evidence_found");
  assert.deepEqual(result.value.personEvidence.people[0].aliases, ["Siheng Chen"]);
  assert.match(result.value.personEvidence.rounds[0].stage, /^odr_reconciliation:/);
  assert.equal(result.value.resources.length, 1);
});

test("ODR reconciliation skips another search when current evidence is authoritative", async () => {
  let calls = 0;
  const service = createMeetingPrepPersonEvidenceReconciliationService({
    personEvidenceService: {
      isEnabled: () => true,
      collect: async () => {
        calls += 1;
        return Result.fail("should not run");
      }
    }
  });
  const resourceBundle = {
    personEvidence: {
      people: [{ name: "陈思衡", authoritySourceIds: ["official-profile"] }]
    }
  };
  const result = await service.reconcile({ resourceBundle }, {
    sources: [{ url: "https://example.com" }]
  });

  assert.equal(result.ok, true);
  assert.equal(result.value, resourceBundle);
  assert.equal(calls, 0);
});

test("ODR reconciliation imports an authoritative person source without another search", async () => {
  let calls = 0;
  const service = createMeetingPrepPersonEvidenceReconciliationService({
    personEvidenceService: {
      isEnabled: () => true,
      collect: async () => {
        calls += 1;
        return Result.fail("should not run");
      }
    }
  });
  const result = await service.reconcile({
    request: { attendeeNames: ["张牧涵"] },
    resourceBundle: {
      queries: [],
      resources: [{
        id: "discovery-pku-profile",
        url: "https://www.ai.pku.edu.cn/info/1139/3168.htm",
        title: "张牧涵（全职）-北京大学人工智能研究院",
        sourceType: "meeting_prep_discovery"
      }, {
        id: "uploaded-meeting-note",
        url: "feishu-file://meeting-note",
        title: "智能纪要：张牧涵.pdf",
        sourceType: "user_document"
      }],
      sources: [],
      claims: [],
      personEvidence: {
        enabled: true,
        attempted: false,
        requestedPeople: ["张牧涵"],
        people: [],
        rounds: [],
        error: "This operation was aborted"
      }
    }
  }, {
    sources: [{
      id: "odr-homepage",
      url: "https://muhanzhang.github.io/",
      title: "https://muhanzhang.github.io/"
    }]
  });

  assert.equal(result.ok, true);
  assert.equal(calls, 0);
  assert.deepEqual(result.value.personEvidence.evidencePaths, ["meeting_prep_discovery"]);
  assert.deepEqual(result.value.personEvidence.people[0].authoritySourceIds, ["discovery-pku-profile"]);
  assert.deepEqual(result.value.personEvidence.people[0].sourceIds, ["discovery-pku-profile"]);
  assert.equal(result.value.resources[0].authority.kind, "official_institution");
});

test("ODR reconciliation retains matched sources when supplemental person search fails", async () => {
  const service = createMeetingPrepPersonEvidenceReconciliationService({
    personEvidenceService: {
      isEnabled: () => true,
      collect: async () => Result.fail("Chromium Search timed out after 12000ms")
    }
  });
  const result = await service.reconcile({
    request: { attendeeNames: ["张牧涵", "李四"] },
    resourceBundle: {
      queries: [],
      resources: [],
      sources: [],
      claims: [],
      personEvidence: {
        enabled: true,
        attempted: false,
        requestedPeople: ["张牧涵", "李四"],
        people: [],
        rounds: []
      }
    }
  }, {
    sources: [{
      id: "odr-pku-profile",
      url: "https://www.ai.pku.edu.cn/info/1009/1772.htm",
      title: "张牧涵（全职）"
    }]
  });

  assert.equal(result.ok, true);
  assert.equal(result.value.resources.length, 1);
  assert.equal(result.value.personEvidence.people[0].name, "张牧涵");
  assert.equal(result.value.personEvidence.reconciliationDegraded, true);
  assert.match(result.value.personEvidence.warning, /timed out/);
});
