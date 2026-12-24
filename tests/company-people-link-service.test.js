const assert = require("node:assert/strict");
const test = require("node:test");
const {
  syncPersonLinksToCompanies,
  extractPersonCompanyRelations,
  mergePeopleLinks,
  normalizePeopleRole
} = require("../person/services/company-people-link-service.js");

test("company people link service syncs accepted person relations to company entries", () => {
  const state = {
    entries: [
      { id: "company_1", type: "公司", title: "蓝海智能", peopleLinks: [] },
      { id: "person_1", type: "人物", title: "张三", personProfile: {
        currentTitle: "CEO",
        companyRelations: [{ companyEntryId: "company_1", companyName: "蓝海智能", role: "CEO" }]
      } }
    ]
  };

  const result = syncPersonLinksToCompanies(state, state.entries[1], { now: "2026-06-28T00:00:00.000Z" });

  assert.equal(result.changed, true);
  assert.deepEqual(state.entries[0].peopleLinks, [{
    personEntryId: "person_1",
    personName: "张三",
    role: "CEO",
    relationType: "current_role",
    source: "person_entry",
    updatedAt: "2026-06-28T00:00:00.000Z"
  }]);
});

test("company people link service resolves company by aliases and removes stale links for same person", () => {
  const state = {
    entries: [
      {
        id: "company_old",
        type: "公司",
        title: "旧公司",
        peopleLinks: [{ personEntryId: "person_1", personName: "张三", role: "CEO", relationType: "current_role", source: "person_entry", updatedAt: "old" }]
      },
      {
        id: "company_1",
        type: "公司",
        title: "蓝海智能科技有限公司",
        companyAliases: "蓝海智能",
        peopleLinks: [{ personEntryId: "person_2", personName: "李四", role: "CTO", relationType: "current_role", source: "person_entry", updatedAt: "old" }]
      },
      {
        id: "person_1",
        type: "人物",
        title: "张三",
        personFacts: [{
          factType: "current_role",
          status: "accepted",
          normalizedValue: { organization: "蓝海智能", role: "创始人兼 CEO", isCurrent: true }
        }]
      }
    ]
  };

  const result = syncPersonLinksToCompanies(state, state.entries[2], { now: "now" });

  assert.equal(result.changed, true);
  assert.deepEqual(state.entries[0].peopleLinks, []);
  assert.deepEqual(state.entries[1].peopleLinks.map((link) => [link.personEntryId, link.personName, link.role]), [
    ["person_2", "李四", "CTO"],
    ["person_1", "张三", "创始人兼 CEO"]
  ]);
});

test("company people link service ignores unrelated same-name companies and dedupes links", () => {
  const relations = extractPersonCompanyRelations({
    id: "person_1",
    type: "人物",
    title: "张三",
    personProfile: {
      companyRelations: [
        { companyEntryId: "company_1", companyName: "蓝海智能", role: "CEO" },
        { companyEntryId: "company_1", companyName: "蓝海智能", role: "CEO" }
      ]
    }
  });
  assert.equal(relations.length, 1);

  const merged = mergePeopleLinks([
    { personEntryId: "person_1", personName: "张三", role: "CEO", relationType: "current_role", source: "person_entry", updatedAt: "old" }
  ], [
    { personEntryId: "person_1", personName: "张三", role: "CEO", relationType: "current_role", source: "person_entry", updatedAt: "new" }
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].updatedAt, "new");
});

test("company people link service normalizes duplicate CEO role variants", () => {
  assert.equal(normalizePeopleRole("创始人兼CEO"), "创始人兼 CEO");
  assert.equal(normalizePeopleRole("Founder & CEO"), "创始人兼 CEO");

  const merged = mergePeopleLinks([], [
    { personEntryId: "person_1", personName: "张三", role: "CEO", relationType: "current_role", source: "person_entry", updatedAt: "1" },
    { personEntryId: "person_1", personName: "张三", role: "创始人兼CEO", relationType: "current_role", source: "person_entry", updatedAt: "2" },
    { personEntryId: "person_1", personName: "张三", role: "Founder & CEO", relationType: "current_role", source: "person_entry", updatedAt: "3" }
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].role, "创始人兼 CEO");
});

test("company people link service collapses duplicate person entries with same name", () => {
  const merged = mergePeopleLinks([], [
    { personEntryId: "person_old", personName: "黄碧薇", role: "CEO", relationType: "current_role", source: "person_entry", updatedAt: "1" },
    { personEntryId: "person_new", personName: "黄碧薇", role: "创始人兼CEO", relationType: "current_role", source: "person_entry", updatedAt: "2" }
  ]);

  assert.equal(merged.length, 1);
  assert.equal(merged[0].personEntryId, "person_new");
  assert.equal(merged[0].role, "创始人兼 CEO");
});

test("company people link service does not normalize unrelated companies", () => {
  const untouchedLinks = [{ personEntryId: "person_other", personName: "李四", role: "首席执行官", relationType: "current_role", source: "person_entry" }];
  const state = {
    entries: [
      { id: "company_1", type: "公司", title: "蓝海智能" },
      { id: "company_2", type: "公司", title: "无关公司", peopleLinks: untouchedLinks },
      {
        id: "person_1",
        type: "人物",
        title: "张三",
        personProfile: {
          companyRelations: [{ companyEntryId: "company_1", companyName: "蓝海智能", role: "CEO" }]
        }
      }
    ]
  };

  const result = syncPersonLinksToCompanies(state, state.entries[2], { now: "2026-01-01T00:00:00.000Z" });
  const unrelatedCompany = state.entries.find((entry) => entry.id === "company_2");

  assert.equal(result.changed, true);
  assert.equal(unrelatedCompany.peopleLinks, untouchedLinks);
});
