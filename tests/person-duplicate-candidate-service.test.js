const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildDuplicatePersonPairs,
  groupDuplicatePeopleByName,
  summarizeOutputPerson
} = require("../person/services/person-duplicate-candidate-service.js");

test("duplicate candidate service groups same-name people", () => {
  const people = [
    { id: "p1", type: "人物", title: "都大龙", updatedAt: "2026-01-01T00:00:00.000Z" },
    { id: "p2", type: "人物", title: "都 大龙", updatedAt: "2026-01-02T00:00:00.000Z" },
    { id: "p3", type: "人物", title: "张三" },
    { id: "c1", type: "公司", title: "都大龙" }
  ];

  const groups = groupDuplicatePeopleByName(people);

  assert.equal(groups.length, 1);
  assert.equal(groups[0].name, "都大龙");
  assert.deepEqual(groups[0].entries.map((entry) => entry.id), ["p1", "p2"]);
});

test("duplicate candidate service builds pairs for a requested name", () => {
  const people = [
    { id: "p1", type: "人物", title: "都大龙", updatedAt: "2026-01-01T00:00:00.000Z" },
    { id: "p2", type: "人物", title: "都大龙", updatedAt: "2026-01-02T00:00:00.000Z" },
    { id: "p3", type: "人物", title: "王伟" },
    { id: "p4", type: "人物", title: "王伟" }
  ];

  const pairs = buildDuplicatePersonPairs(people, { name: "都大龙" });

  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].left.id, "p1");
  assert.equal(pairs[0].right.id, "p2");
});

test("duplicate candidate service builds an explicit id pair", () => {
  const people = [
    { id: "left", type: "人物", title: "张三" },
    { id: "right", type: "人物", title: "李四" }
  ];

  const pairs = buildDuplicatePersonPairs(people, { leftId: "left", rightId: "right" });

  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].left.title, "张三");
  assert.equal(pairs[0].right.title, "李四");
});

test("duplicate candidate service summarizes output person", () => {
  const summary = summarizeOutputPerson({
    id: "p1",
    title: "都大龙",
    summary: "都大龙现任章鱼动力 CEO。",
    updatedAt: "2026-01-01T00:00:00.000Z",
    personProfile: {
      currentTitle: "CEO",
      currentCompanies: ["章鱼动力"],
      companyRelations: [{ companyEntryId: "c1", companyName: "章鱼动力", role: "CEO" }]
    }
  });

  assert.deepEqual(summary, {
    id: "p1",
    title: "都大龙",
    role: "CEO",
    companies: ["章鱼动力"],
    relations: [{ companyId: "c1", companyName: "章鱼动力", role: "CEO" }],
    summary: "都大龙现任章鱼动力 CEO。",
    updatedAt: "2026-01-01T00:00:00.000Z"
  });
});
