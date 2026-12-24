const test = require("node:test");
const assert = require("node:assert/strict");
const { EntryBuilder } = require("../entry/entry-builder.js");

test("EntryBuilder chains entry construction and validates required fields", () => {
  const entry = EntryBuilder.from({}, { now: () => "2026-07-03T00:00:00.000Z" })
    .withId("entry1")
    .withTitle(" 测试公司 ")
    .withType("公司")
    .withStatus("已发布")
    .withOwner("")
    .withSummary("测试公司提供企业服务。")
    .withCompanyIntro("测试公司是一家企业服务公司。")
    .withCompanyIntroData({ oneLine: { content: "测试公司提供企业服务。" } })
    .withSections({ 公司简介: "测试公司提供企业服务。" })
    .withFormattedSections({})
    .withTags(["公司", "AI 草稿"], { exclude: ["AI 草稿"] })
    .withSources(["src1", "src1", ""])
    .withTimeline([{ date: "2026", text: "发布" }])
    .withVersion({ at: "2026-07-03T00:00:00.000Z", by: "tester", reason: "测试" })
    .withUpdatedAt()
    .build();

  assert.equal(entry.title, "测试公司");
  assert.equal(entry.owner, "待分配");
  assert.equal(entry.updatedAt, "2026-07-03T00:00:00.000Z");
  assert.deepEqual(entry.tags, ["公司"]);
  assert.deepEqual(entry.sourceIds, ["src1"]);
  assert.deepEqual(entry.versions, [{ at: "2026-07-03T00:00:00.000Z", by: "tester", reason: "测试" }]);
});

test("EntryBuilder build() rejects entries without title or type", () => {
  assert.throws(
    () => EntryBuilder.from({ type: "公司" }).build(),
    /Entry title is required/
  );
  assert.throws(
    () => EntryBuilder.from({ title: "测试公司", type: "" }).build(),
    /Entry type is required/
  );
});

test("EntryBuilder can mutate existing entries and centralize merge helpers", () => {
  const entry = {
    id: "entry1",
    title: "测试公司",
    type: "公司",
    tags: ["已发布"],
    sourceIds: ["src1"],
    versions: [{ at: "old", by: "tester", reason: "old" }]
  };
  const repo = {
    addEntrySourceIds(target, sourceIds) {
      target.sourceIds = Array.from(new Set([...(target.sourceIds || []), ...(sourceIds || [])]));
    }
  };
  const companyEvidenceService = {
    buildFieldEvidence(target, sources) {
      return [{ field: "公司简介", value: target.summary, sourceId: sources[0].id }];
    }
  };
  const citationEvidenceService = {
    buildEntryCitations(target, sources) {
      return { [target.summary]: sources.map((source) => source.id) };
    }
  };

  const result = EntryBuilder.mutate(entry, { now: () => "2026-07-03T01:00:00.000Z" })
    .withSummary("测试公司提供企业服务。")
    .withCompanyIntro("测试公司提供企业服务。")
    .withSections({ 公司简介: "测试公司提供企业服务。" })
    .withSources(["src2", "src1"], { repo, mode: "add" })
    .withTags(["AI 草稿", "公司"], { merge: true })
    .withCitations(citationEvidenceService, [{ id: "src2" }])
    .withFieldEvidence(companyEvidenceService, [{ id: "src2" }])
    .withClaims()
    .withCompanyAliases((target) => [target.title, "测试"])
    .withVersion({ at: "new", by: "tester", reason: "new" }, { prepend: true })
    .withUpdatedAt()
    .build();

  assert.equal(result, entry);
  assert.deepEqual(entry.sourceIds, ["src1", "src2"]);
  assert.deepEqual(entry.tags, ["已发布", "AI 草稿", "公司"]);
  assert.deepEqual(entry.citations, { "测试公司提供企业服务。": ["src2"] });
  assert.deepEqual(entry.fieldEvidence, [{ field: "公司简介", value: "测试公司提供企业服务。", sourceId: "src2" }]);
  assert.deepEqual(entry.companyAliases, ["测试公司", "测试"]);
  assert.equal(entry.versions[0].reason, "new");
  assert.equal(entry.updatedAt, "2026-07-03T01:00:00.000Z");
});
