const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildEntryVersionSnapshot,
  summarizeEntryVersionDiff,
  buildEntryRegenerationCompareReport
} = require("../entry/entry-version-service.js");
const { buildEntryVersionId } = require("../storage/postgres/postgres-wiki-store.js");

test("entry version snapshot keeps full restorable content", () => {
  const snapshot = buildEntryVersionSnapshot({
    id: "entry_1",
    title: "测试公司",
    type: "公司",
    summary: "摘要",
    companyIntro: "公司介绍",
    companyIntroData: { ceo: "张三", founded: "2024年" },
    sections: { "本轮融资": "A轮" },
    formattedSections: { "融资历史": [{ round: "天使轮" }] },
    citations: { C1: { url: "https://example.com" } },
    directoryCategoryClassification: {
      method: "ai",
      categories: [{ level1: "AI 与智能化", level2: "大模型" }]
    },
    sourceIds: ["C1"],
    companyAliases: ["测试"],
    tags: ["AI"],
    updatedAt: "2026-06-23T10:00:00.000Z"
  });

  assert.deepEqual(Object.keys(snapshot).sort(), [
    "citations",
    "companyAliases",
    "companyIntro",
    "companyIntroData",
    "createdAt",
    "directoryCategoryClassification",
    "formattedSections",
    "id",
    "ingestedAt",
    "sections",
    "sourceIds",
    "status",
    "summary",
    "tags",
    "title",
    "type",
    "updatedAt"
  ].sort());
  assert.equal(snapshot.companyIntroData.ceo, "张三");
  assert.equal(snapshot.directoryCategoryClassification.categories[0].level2, "大模型");
  assert.equal(snapshot.sections["本轮融资"], "A轮");
  assert.equal(snapshot.sourceIds[0], "C1");
});

test("entry version diff summarizes field and section changes", () => {
  const previous = buildEntryVersionSnapshot({
    title: "测试公司",
    summary: "旧摘要",
    sections: { CEO: "张三", "本轮融资": "A轮" },
    directoryCategoryClassification: {
      method: "ai",
      categories: [{ level1: "AI 与智能化", level2: "AI 应用" }]
    },
    sourceIds: ["C1"]
  });
  const next = buildEntryVersionSnapshot({
    title: "测试公司",
    summary: "新摘要",
    sections: { CEO: "李四", "融资历史": "天使轮" },
    directoryCategoryClassification: {
      method: "ai",
      categories: [{ level1: "AI 与智能化", level2: "大模型" }]
    },
    sourceIds: ["C1", "C2"]
  });

  const diff = summarizeEntryVersionDiff(previous, next);

  assert.equal(diff.type, "update");
  assert.ok(diff.changedFields.includes("summary"));
  assert.ok(diff.changedFields.includes("sections"));
  assert.ok(diff.changedFields.includes("sourceIds"));
  assert.ok(diff.changedFields.includes("directoryCategoryClassification"));
  assert.match(diff.summary, /摘要/);
  assert.match(diff.summary, /正文栏目/);
  assert.deepEqual(diff.regressionSignals, []);
  assert.equal(diff.regressionBlocking, false);
});

test("entry version diff records blocking regression signals", () => {
  const previous = buildEntryVersionSnapshot({
    type: "公司",
    summary: "完整公司摘要",
    sections: { CEO: "张三", 公司定位: "企业软件平台" },
    sourceIds: ["s1", "s2", "s3"]
  });
  const next = buildEntryVersionSnapshot({
    type: "公司",
    summary: "",
    sections: { CEO: "", 公司定位: "" },
    sourceIds: []
  });

  const diff = summarizeEntryVersionDiff(previous, next);

  assert.equal(diff.regressionBlocking, true);
  assert.equal(diff.regressionSignals.some((signal) => signal.kind === "narrative_loss"), true);
  assert.equal(diff.regressionSignals.some((signal) => signal.kind === "core_section_loss"), true);
  assert.equal(diff.regressionSignals.some((signal) => signal.kind === "source_collapse"), true);
});

test("entry version diff compares top company intro data by field", () => {
  const previous = buildEntryVersionSnapshot({
    title: "测试公司",
    companyIntroData: {
      basicInfo: {
        公司名称: "测试公司",
        公司阶段: "A轮",
        CEO: "张三",
        "官网 / 产品链接": "https://old.example.com"
      }
    }
  });
  const next = buildEntryVersionSnapshot({
    title: "测试公司",
    companyIntroData: {
      basicInfo: {
        公司名称: "测试公司",
        公司阶段: "B轮",
        CEO: "李四",
        "官网 / 产品链接": "https://new.example.com"
      }
    }
  });

  const diff = summarizeEntryVersionDiff(previous, next);
  const labels = diff.details.map((item) => item.label);

  assert.ok(labels.includes("顶部信息 / 公司基本信息 / 公司阶段"));
  assert.ok(labels.includes("顶部信息 / 公司基本信息 / CEO"));
  assert.ok(labels.includes("顶部信息 / 公司基本信息 / 官网 / 产品链接"));
  assert.ok(diff.details.some((item) => item.before === "A轮" && item.after === "B轮"));
  assert.ok(diff.details.some((item) => item.before === "张三" && item.after === "李四"));
});

test("entry version id uses date, entry id and padded version number", () => {
  const id = buildEntryVersionId("entry_mqqbyxbu_59rck", 12, new Date("2026-06-23T01:02:03.000Z"));
  assert.equal(id, "version_20260623_entry_mqqbyxbu_59rck_012");
});

test("entry regeneration compare report records auto actions", () => {
  const report = buildEntryRegenerationCompareReport({
    previous: {
      id: "entry_1",
      title: "测试公司",
      summary: "旧摘要",
      sections: { 融资历史: "旧融资" }
    },
    next: {
      id: "entry_1",
      title: "测试公司",
      summary: "新摘要",
      sections: { 融资历史: "旧融资", CEO: "张三" }
    },
    quality: {
      status: "ready",
      score: 84,
      findings: [
        { severity: "warn", category: "material_evidence_weak", title: "关键公司字段证据不足" },
        { severity: "warn", category: "company_evidence_conflict", title: "公司字段存在来源冲突" }
      ]
    },
    preservedFields: [{ field: "融资历史", reason: "incoming_missing" }],
    generatedAt: "2026-06-25T00:00:00.000Z"
  });

  assert.equal(report.kind, "entry_regeneration_compare");
  assert.equal(report.title, "测试公司");
  assert.equal(report.diff.type, "update");
  assert.equal(report.preservedFields[0].field, "融资历史");
  assert.deepEqual(report.autoActions.map((item) => item.type), [
    "supplement_evidence",
    "rerun_conflicted_fields",
    "rerun_preserved_fields"
  ]);
});

test("entry version snapshot and diff cover defaults and unchanged content", () => {
  assert.deepEqual(buildEntryVersionSnapshot({ sourceIds: "bad", companyAliases: null, tags: {} }).sourceIds, []);
  const initial = summarizeEntryVersionDiff(null, {});
  assert.deepEqual(initial, { type: "initial", changedFields: ["initial"], summary: "初始版本", details: [] });
  const snapshot = buildEntryVersionSnapshot({ id: "e", title: "Same" });
  const unchanged = summarizeEntryVersionDiff(snapshot, clone(snapshot));
  assert.equal(unchanged.type, "unchanged");
  assert.equal(unchanged.summary, "无内容变化");
  assert.deepEqual(unchanged.details, []);
});

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

test("entry version diff covers scalar, array and object add remove and change", () => {
  const previous = {
    title: "Old", type: "公司", status: "草稿", summary: "x".repeat(200), companyIntro: "old",
    sourceIds: ["s1", "s2"], companyAliases: ["Old Alias"], tags: "invalid",
    sections: { removed: "x", changed: { b: 2, a: 1 } },
    formattedSections: { old: {} }, citations: null
  };
  const next = {
    title: "New", type: "人物", status: "已发布", summary: "y".repeat(200), companyIntro: "new",
    sourceIds: ["s2", "s3"], companyAliases: "invalid", tags: ["new"],
    sections: { added: "y", changed: { a: 1, b: 3 } },
    formattedSections: null, citations: { c1: { url: "u" } }
  };
  const diff = summarizeEntryVersionDiff(previous, next);
  assert.equal(diff.type, "update");
  assert.match(diff.details.find(({ field }) => field === "summary").before, /\.\.\.$/);
  const sources = diff.details.find(({ field }) => field === "sourceIds");
  assert.deepEqual(sources.added, ["s3"]);
  assert.deepEqual(sources.removed, ["s1"]);
  const sections = diff.details.find(({ field }) => field === "sections");
  assert.deepEqual(sections.added, ["added"]);
  assert.deepEqual(sections.removed, ["removed"]);
  assert.deepEqual(sections.changed, ["changed"]);
  assert.equal(diff.changedFields.includes("citations"), true);
});

test("entry version diff flattens intro data arrays, leaf objects and large changes", () => {
  const previousFields = {};
  const nextFields = {};
  for (let index = 0; index < 24; index += 1) {
    previousFields[`field${index}`] = { value: `old${index}` };
    nextFields[`field${index}`] = { text: `new${index}` };
  }
  previousFields.array = ["A", null, { name: "Fund" }];
  nextFields.array = ["B", 2, { url: "https://example.test" }];
  previousFields.empty = {};
  nextFields.empty = { nested: { content: "value" } };
  const diff = summarizeEntryVersionDiff({ companyIntroData: { progress: previousFields } }, { companyIntroData: { progress: nextFields } });
  assert.equal(diff.details.some(({ field }) => field === "companyIntroData"), true);
  assert.equal(diff.details.filter(({ field }) => field.startsWith("companyIntroData.")).length, 20);
  assert.match(diff.details.find(({ field }) => field === "companyIntroData").after, /前 20 项/);

  const jsonOnly = summarizeEntryVersionDiff({ companyIntroData: {} }, { companyIntroData: { empty: {} } });
  assert.equal(jsonOnly.details[0].field, "companyIntroData");
});

test("entry regeneration report normalizes malformed findings and preserved fields", () => {
  const report = buildEntryRegenerationCompareReport({
    previous: { id: "e", title: "Old" },
    next: { id: "", title: "" },
    quality: {
      score: "9",
      findings: [
        { category: "company_evidence_current_snapshot_only" },
        { title: "Only title" },
        { message: "Only message", severity: "warn" },
        {}
      ]
    },
    preservedFields: ["CEO", { name: "融资历史", reason: " weak " }, null, {}, 42]
  });
  assert.equal(report.title, "Old");
  assert.equal(report.entryId, "e");
  assert.equal(report.quality.score, 9);
  assert.equal(report.quality.findings.length, 3);
  assert.equal(report.quality.findings[0].severity, "info");
  assert.deepEqual(report.preservedFields, [{ field: "CEO", reason: "" }, { field: "融资历史", reason: "weak" }]);
  assert.deepEqual(report.autoActions.map(({ type }) => type), ["supplement_evidence", "rerun_preserved_fields"]);

  const defaults = buildEntryRegenerationCompareReport();
  assert.equal(defaults.diff.type, "initial");
  assert.equal(defaults.quality.score, 0);
  assert.deepEqual(defaults.preservedFields, []);
});
