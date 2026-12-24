const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanyEntryFixture,
  createEntryFixture,
  createPersonEntryFixture,
  createSourceFixture,
  createWikiStateFixture
} = require("./helpers/entry-fixtures.js");

test("entry fixtures build conservative defaults and allow focused overrides", () => {
  const entry = createEntryFixture({ id: "entry_custom", title: "自定义条目" });
  const company = createCompanyEntryFixture({ companyAliases: ["自定义公司"] });
  const person = createPersonEntryFixture({ title: "李四" });
  const source = createSourceFixture({ usedBy: ["entry_custom"] });
  const state = createWikiStateFixture({ entries: [entry], sources: [source] });

  assert.equal(entry.id, "entry_custom");
  assert.equal(company.type, "公司");
  assert.deepEqual(company.companyAliases, ["自定义公司"]);
  assert.equal(person.type, "人物");
  assert.deepEqual(source.usedBy, ["entry_custom"]);
  assert.deepEqual(state.entries, [entry]);
});
