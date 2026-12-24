const assert = require("node:assert/strict");
const test = require("node:test");
const { createPersonDuplicateMergeService } = require("../person/services/person-duplicate-merge-service.js");

test("person duplicate merge service dry-runs merged person and preserves survivor current role", async () => {
  const store = createFakeStore([
    buildPerson("person_survivor", "都大龙", "创始人兼CEO", "章鱼动力"),
    buildPerson("person_duplicate", "都大龙", "联合创始人、CTO", "鉴智机器人")
  ]);
  const service = createPersonDuplicateMergeService({
    postgresWikiStore: store,
    now: () => "2026-01-01T00:00:00.000Z"
  });

  const result = await service.mergeDuplicatePair({
    survivorId: "person_survivor",
    duplicateId: "person_duplicate",
    decision: {
      samePerson: true,
      confidence: 0.95,
      recommendedAction: "merge",
      survivorId: "person_survivor",
      reason: "同一职业轨迹"
    },
    dryRun: true
  });

  assert.equal(result.ok, true);
  assert.equal(result.dryRun, true);
  assert.equal(result.survivor.role, "创始人兼CEO");
  assert.deepEqual(result.survivor.companies, ["章鱼动力", "鉴智机器人"]);
  assert.equal(result.survivor.relationCount, 2);
  assert.equal(store.writes.length, 0);
  assert.equal(store.deletes.length, 0);
});

test("person duplicate merge service applies merge and rewrites company people links", async () => {
  const companyA = {
    id: "company_a",
    type: "公司",
    title: "章鱼动力",
    peopleLinks: [{ personEntryId: "person_survivor", personName: "都大龙", role: "CEO", relationType: "current_role", source: "person_entry", updatedAt: "old" }]
  };
  const companyB = {
    id: "company_b",
    type: "公司",
    title: "鉴智机器人",
    peopleLinks: [{ personEntryId: "person_duplicate", personName: "都大龙", role: "CTO", relationType: "current_role", source: "person_entry", updatedAt: "old" }]
  };
  const store = createFakeStore([
    buildPerson("person_survivor", "都大龙", "创始人兼CEO", "章鱼动力", "company_a"),
    buildPerson("person_duplicate", "都大龙", "联合创始人、CTO", "鉴智机器人", "company_b"),
    companyA,
    companyB
  ]);
  const service = createPersonDuplicateMergeService({
    postgresWikiStore: store,
    now: () => "2026-01-01T00:00:00.000Z"
  });

  const result = await service.mergeDuplicatePair({
    survivorId: "person_survivor",
    duplicateId: "person_duplicate",
    decision: { samePerson: true, confidence: 0.95, recommendedAction: "merge", survivorId: "person_survivor" },
    humanConfirmed: true,
    dryRun: false
  });

  assert.equal(result.ok, true);
  assert.equal(store.deletes[0], "person_duplicate");
  const mergedPerson = store.writes.find((entry) => entry.id === "person_survivor");
  assert.equal(mergedPerson.personProfile.currentTitle, "创始人兼CEO");
  assert.deepEqual(mergedPerson.personProfile.currentCompanies, ["章鱼动力", "鉴智机器人"]);
  assert.deepEqual(mergedPerson.personProfile.companyRelations.map((relation) => [relation.companyEntryId, relation.companyName, relation.role]), [
    ["company_a", "章鱼动力", "创始人兼CEO"],
    ["company_b", "鉴智机器人", "联合创始人、CTO"]
  ]);
  assert.equal(mergedPerson.personFacts.every((fact) => fact.personId === "person_survivor"), true);
  const updatedCompanyB = store.writes.find((entry) => entry.id === "company_b");
  assert.deepEqual(updatedCompanyB.peopleLinks.map((link) => [link.personEntryId, link.personName]), [["person_survivor", "都大龙"]]);
  assert.equal(updatedCompanyB.peopleLinks[0].role, "联合创始人、CTO");
  assert.equal(store.versions[0].entry.id, "person_survivor");
  assert.equal(store.commits.length, 1);
});

test("person duplicate merge requires explicit human confirmation for published entries", async () => {
  const store = createFakeStore([
    buildPerson("person_survivor", "都大龙", "CEO", "章鱼动力"),
    buildPerson("person_duplicate", "都大龙", "CTO", "鉴智机器人")
  ]);
  const service = createPersonDuplicateMergeService({ postgresWikiStore: store });

  const result = await service.mergeDuplicatePair({
    survivorId: "person_survivor",
    duplicateId: "person_duplicate",
    decision: { samePerson: true, confidence: 0.99, recommendedAction: "merge" },
    dryRun: false
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "PERSON_MERGE_HUMAN_CONFIRMATION_REQUIRED");
  assert.equal(store.writes.length, 0);
  assert.equal(store.deletes.length, 0);
});

test("person duplicate merge fails closed without the atomic identity repository", async () => {
  const store = createFakeStore([
    buildPerson("person_survivor", "都大龙", "CEO", "章鱼动力"),
    buildPerson("person_duplicate", "都大龙", "CTO", "鉴智机器人")
  ]);
  delete store.commitPersonIdentityMerge;
  const service = createPersonDuplicateMergeService({ postgresWikiStore: store });

  const result = await service.mergeDuplicatePair({
    survivorId: "person_survivor",
    duplicateId: "person_duplicate",
    humanConfirmed: true,
    dryRun: false
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /atomic person identity merge repository unavailable/i);
  assert.equal(store.writes.length, 0);
  assert.equal(store.deletes.length, 0);
});

function buildPerson(id, title, role, companyName, companyId = "") {
  return {
    id,
    type: "人物",
    title,
    status: "已发布",
    summary: `${title}现任${companyName} ${role}。`,
    personProfile: {
      currentTitle: role,
      currentCompanies: [companyName],
      companyRelations: [{
        companyEntryId: companyId,
        companyId,
        companyName,
        companyNames: [companyName],
        role,
        relationType: "current_role"
      }],
      profileText: `${title}现任${companyName} ${role}。`
    },
    sections: {
      当前身份: `${title}现任${companyName} ${role}。`,
      人物简介: `${title}现任${companyName} ${role}。`,
      关联公司: companyName
    },
    personFacts: [{
      id: `fact_${id}`,
      personId: id,
      factType: "current_role",
      status: "accepted",
      value: { organization: companyName, companyEntryId: companyId, role, isCurrent: true }
    }],
    evidence: [{ id: `evidence_${id}`, personId: id, excerpt: `${title} ${companyName} ${role}` }],
    tags: ["人物", role]
  };
}

function createFakeStore(entries) {
  const state = { entries: JSON.parse(JSON.stringify(entries)) };
  return {
    writes: [], commits: [],
    deletes: [],
    versions: [],
    async readClientState() {
      return JSON.parse(JSON.stringify(state));
    },
    async readEntryById(entryId) {
      return JSON.parse(JSON.stringify(state.entries.find((entry) => entry.id === entryId) || null));
    },
    async writeEntryRecord(entry) {
      this.writes.push(JSON.parse(JSON.stringify(entry)));
      const index = state.entries.findIndex((item) => item.id === entry.id);
      if (index >= 0) state.entries[index] = JSON.parse(JSON.stringify(entry));
      else state.entries.push(JSON.parse(JSON.stringify(entry)));
      return { ok: true };
    },
    async deleteEntryRecord(entryId) {
      this.deletes.push(entryId);
      state.entries = state.entries.filter((entry) => entry.id !== entryId);
      return { ok: true };
    },
    async recordEntryVersionAndUpdatePointer(payload) {
      this.versions.push(payload);
      return { ok: true };
    },
    async commitPersonIdentityMerge(payload) {
      this.commits.push(JSON.parse(JSON.stringify(payload)));
      this.writes.push(JSON.parse(JSON.stringify(payload.survivor)));
      this.writes.push(...JSON.parse(JSON.stringify(payload.changedCompanies || [])));
      this.deletes.push(payload.duplicate.id);
      this.versions.push({ entry: JSON.parse(JSON.stringify(payload.survivor)) });
      state.entries = state.entries
        .filter((entry) => entry.id !== payload.duplicate.id)
        .map((entry) => {
          if (entry.id === payload.survivor.id) return JSON.parse(JSON.stringify(payload.survivor));
          return JSON.parse(JSON.stringify((payload.changedCompanies || []).find((company) => company.id === entry.id) || entry));
        });
      return { ok: true, survivorId: payload.survivor.id };
    }
  };
}
