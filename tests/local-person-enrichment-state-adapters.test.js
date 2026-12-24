"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createLocalPersonSourceEnrichmentStateAdapter
} = require("../storage/local/person-source-enrichment-state-adapter.js");
const {
  createLocalPersonCeoEnrichmentStateAdapter
} = require("../storage/local/person-ceo-enrichment-state-adapter.js");
const {
  syncPersonLinksToCompanies
} = require("../person/services/company-people-link-service.js");

test("local person source enrichment commits only the target person and latest company links", async () => {
  let persisted = buildState();
  const events = [];
  const adapter = createLocalPersonSourceEnrichmentStateAdapter({
    readState: async () => clone(persisted),
    writeState: async (next) => { persisted = clone(next); },
    appendAuditEvent: async (type, detail) => events.push({ type, detail }),
    syncPersonLinks: syncPersonLinksToCompanies,
    now: () => "2026-10-05T00:00:00.000Z"
  });
  const mutation = await adapter.readPersonMutation("person_1");
  assert.deepEqual(Object.keys(mutation.state), ["entries"]);
  mutation.entry.personFacts = [{
    id: "role_1",
    factType: "current_role",
    status: "accepted",
    normalizedValue: {
      companyEntryId: "company_1",
      organization: "示例科技",
      role: "CEO"
    }
  }];
  persisted.entries.push({ id: "entry_concurrent", type: "报告", title: "并发新增" });
  persisted.entries.find((entry) => entry.id === "company_1").summary = "并发更新后的公司简介";
  persisted.financingRadar.notificationClaims.claim_2 = { status: "sending" };

  await adapter.writePersonMutation(mutation, { source: "manual_person_enrichment" });

  assert.equal(persisted.entries.some((entry) => entry.id === "entry_concurrent"), true);
  const company = persisted.entries.find((entry) => entry.id === "company_1");
  assert.equal(company.summary, "并发更新后的公司简介");
  assert.deepEqual(company.peopleLinks.map((link) => [link.personEntryId, link.role]), [["person_1", "CEO"]]);
  assert.deepEqual(persisted.financingRadar.notificationClaims.claim_2, { status: "sending" });
  assert.equal(events.some((event) => event.type === "state.full_state_write_fallback"), false);
  assert.equal(events[0].type, "person.enrichment.local_entries_projection_read");
  assert.equal(events.at(-1).type, "person.enrichment.local_targeted_commit");
  assert.deepEqual(events.at(-1).detail.changedCompanyIds, ["company_1"]);
});

test("local person source enrichment rejects a stale target person", async () => {
  let persisted = buildState();
  let writes = 0;
  const adapter = createLocalPersonSourceEnrichmentStateAdapter({
    readState: async () => clone(persisted),
    writeState: async () => { writes += 1; },
    appendAuditEvent: async () => {}
  });
  const mutation = await adapter.readPersonMutation("person_1");
  mutation.entry.summary = "迟到的人物补全";
  persisted.entries.find((entry) => entry.id === "person_1").summary = "并发人工编辑";

  await assert.rejects(
    () => adapter.writePersonMutation(mutation),
    /target person_1 changed.*refusing stale snapshot/i
  );
  assert.equal(writes, 0);
  assert.equal(persisted.entries.find((entry) => entry.id === "person_1").summary, "并发人工编辑");
});

test("local CEO enrichment start and completion use targeted snapshot merges", async () => {
  let persisted = buildState();
  const events = [];
  const adapter = createLocalPersonCeoEnrichmentStateAdapter({
    readState: async () => clone(persisted),
    writeState: async (next) => { persisted = clone(next); },
    appendAuditEvent: async (type, detail) => events.push({ type, detail }),
    syncPersonLinks: syncPersonLinksToCompanies,
    now: () => "2026-10-05T00:00:00.000Z"
  });
  const started = await adapter.readStateForStart({ personId: "person_1", companyId: "company_1" });
  assert.deepEqual(Object.keys(started), ["entries"]);
  started.entries.find((entry) => entry.id === "person_1").personProfile.enrichmentStatus = "enriching";
  persisted.financingRadar.notificationClaims.claim_2 = { status: "sending" };
  await adapter.writeStartedState(started, { personId: "person_1", companyId: "company_1" });

  const latest = await adapter.readLatestState({ personId: "person_1", companyId: "company_1" });
  assert.deepEqual(Object.keys(latest), ["entries"]);
  const person = latest.entries.find((entry) => entry.id === "person_1");
  person.personProfile.enrichmentStatus = "completed";
  person.personFacts = [{
    id: "role_1",
    factType: "current_role",
    status: "accepted",
    normalizedValue: { companyEntryId: "company_1", organization: "示例科技", role: "CEO" }
  }];
  persisted.entries.find((entry) => entry.id === "company_1").summary = "补全期间更新";
  await adapter.writeCompletedState(latest, person, { personId: "person_1", companyId: "company_1" });

  assert.equal(persisted.entries.find((entry) => entry.id === "person_1").personProfile.enrichmentStatus, "completed");
  assert.equal(persisted.entries.find((entry) => entry.id === "company_1").summary, "补全期间更新");
  assert.equal(persisted.entries.find((entry) => entry.id === "company_1").peopleLinks[0].personEntryId, "person_1");
  assert.deepEqual(persisted.financingRadar.notificationClaims.claim_2, { status: "sending" });
  assert.equal(events.some((event) => event.type === "state.full_state_write_fallback"), false);
  assert.deepEqual(events.filter((event) => event.type === "person.enrichment.local_entries_projection_read")
    .map((event) => event.detail.operation), [
      "person.ceo_enrichment.start.read",
      "person.ceo_enrichment.latest.read"
    ]);
  assert.deepEqual(events.filter((event) => event.type === "person.enrichment.local_targeted_commit")
    .map((event) => event.detail.operation), ["ceo_enrichment_start", "ceo_enrichment_completed"]);
});

function buildState() {
  return {
    entries: [
      {
        id: "person_1",
        type: "人物",
        title: "张三",
        summary: "原人物简介",
        personProfile: {
          currentCompanies: ["示例科技"],
          companyRelations: [{ companyEntryId: "company_1", companyName: "示例科技", role: "CEO" }]
        },
        personFacts: []
      },
      { id: "company_1", type: "公司", title: "示例科技", summary: "原公司简介" },
      { id: "entry_existing", type: "报告", title: "既有报告" }
    ],
    financingRadar: { notificationClaims: { claim_1: { status: "sent" } } }
  };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
