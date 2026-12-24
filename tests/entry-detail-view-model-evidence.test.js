const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/entry-detail-view-model.js");
const multiPageFixture = require("./fixtures/company-evidence-multi-page.json");
test("entry detail view model derives company evidence status from matched sources", () => {
  const entry = {
    id: "entry_company",
    title: "蓝海智能",
    type: "公司",
    summary: "蓝海智能是一家AI医疗公司。",
    companyIntro: "公司官网展示其产品和业务。",
    sections: {
      产品服务: "智能诊疗平台。",
      团队: "CEO信息暂缺。",
      融资历史: "融资金额待核验。"
    },
    sourceIds: ["src_1", "src_2", "src_3"]
  };
  const sourceRows = [
    { source: { id: "src_1", title: "蓝海智能公司简介" }, ref: { sourceTitle: "蓝海智能公司简介", summary: "摘要 公司 简介" } },
    { source: { id: "src_2", title: "蓝海智能官网介绍" }, ref: { sourceTitle: "蓝海智能官网介绍", summary: "公司 官网 简介" } },
    { source: { id: "src_3", title: "蓝海智能产品技术报道" }, ref: { sourceTitle: "蓝海智能产品技术报道", summary: "产品 技术 平台" } }
  ];
  const vm = create({
    getState: () => ({ entries: [entry], sources: sourceRows.map((row) => row.source) }),
    getUiState: () => ({ selectedEntryId: "entry_company", activeEntrySourceType: "all" }),
    entryDetailModel: { getVisibleEntrySections: () => Object.entries(entry.sections) },
    buildEntrySourceRows: () => sourceRows
  });

  const overview = vm.getCompanyEvidenceOverview(entry);
  const byLabel = new Map(overview.fields.map((field) => [field.label, field]));

  assert.equal(overview.metrics.sourceCount, 3);
  assert.equal(byLabel.get("摘要").status, "verified");
  assert.equal(byLabel.get("产品服务").status, "single");
  assert.equal(byLabel.get("团队").status, "weak");
  assert.equal(byLabel.get("融资历史").status, "pending");
  assert.equal(overview.metrics.pendingCount, 1);
  assert.equal(overview.metrics.weakCount, 1);
  assert.ok(overview.gaps.some((gap) => gap.field === "团队" && gap.status === "weak"));
});

test("entry detail view model does not infer formal company relations from sections", () => {
  const vm = create({
    getState: () => ({ entries: [], sources: [] }),
    getUiState: () => ({}),
    entryDetailModel: { getVisibleEntrySections: () => [] },
    buildEntrySourceRows: () => []
  });

  assert.equal(vm.buildCompanyRelationGraph, undefined);
});

test("entry detail view model prefers saved company field evidence", () => {
  const entry = {
    id: "entry_company",
    title: "蓝海智能",
    type: "公司",
    sourceIds: ["src_1"],
    summary: "摘要",
    fieldEvidence: [{
      fieldKey: "sections.融资历史",
      fieldLabel: "融资历史",
      valuePreview: "2025年完成B轮融资。",
      status: "conflict",
      confidence: 0.35,
      reasons: ["发现 1 处来源冲突"],
      sources: [{ sourceId: "src_1", sourceTitle: "融资报道", claim: "公司完成B轮融资", quote: "2025年完成B轮融资。" }],
      conflicts: [{ kind: "round", values: ["B轮", "C轮"], sourceIds: ["src_1", "src_2"] }]
    }]
  };
  const sourceRows = [
    { source: { id: "src_1", title: "融资报道" }, ref: { sourceTitle: "融资报道", summary: "融资" } }
  ];
  const vm = create({
    getState: () => ({ entries: [entry], sources: sourceRows.map((row) => row.source) }),
    getUiState: () => ({ selectedEntryId: "entry_company", activeEntrySourceType: "all" }),
    entryDetailModel: { getVisibleEntrySections: () => [] },
    buildEntrySourceRows: () => sourceRows
  });

  const overview = vm.getCompanyEvidenceOverview(entry);

  assert.equal(overview.fields.length, 1);
  assert.equal(overview.mode, "saved");
  assert.equal(overview.fields[0].value, "2025年完成B轮融资。");
  assert.equal(overview.fields[0].status, "conflict");
  assert.equal(overview.fields[0].reason, "发现 1 处来源冲突");
  assert.equal(overview.fields[0].sourceRows[0].source.id, "src_1");
  assert.equal(overview.metrics.conflictCount, 1);
});

test("entry detail view model matches saved company evidence by url before source id", () => {
  const entry = {
    id: "entry_company",
    title: "巡航新材",
    type: "公司",
    sourceIds: ["src_1"],
    fieldEvidence: [{
      fieldKey: "sections.融资历史",
      fieldLabel: "融资历史",
      status: "single",
      sources: [{
        sourceId: "src_1",
        sourceTitle: "巡航新材料获数千万元Pre A轮融资",
        url: "https://www.seccw.com/document/detail/id/36793.html",
        quote: "巡航新材料完成数千万元Pre A轮融资。"
      }]
    }]
  };
  const sourceRows = [
    {
      source: { id: "src_1", title: "巡航新材 融资雷达" },
      ref: {
        kind: "url",
        index: 0,
        href: "https://www.innohere.com/ir/161974/dynamics.html",
        sourceTitle: "巡航新材料 - 公司详情",
        summary: "巡航新材料成立于2024年6月"
      }
    },
    {
      source: { id: "src_1", title: "巡航新材 融资雷达" },
      ref: {
        kind: "url",
        index: 1,
        href: "https://www.seccw.com/document/detail/id/36793.html",
        sourceTitle: "巡航新材料获数千万元Pre A轮融资",
        summary: "巡航新材料完成数千万元Pre A轮融资"
      }
    }
  ];
  const vm = create({
    getState: () => ({ entries: [entry], sources: sourceRows.map((row) => row.source) }),
    getUiState: () => ({ selectedEntryId: "entry_company", activeEntrySourceType: "all" }),
    entryDetailModel: { getVisibleEntrySections: () => [] },
    buildEntrySourceRows: () => sourceRows
  });

  const overview = vm.getCompanyEvidenceOverview(entry);

  assert.equal(overview.fields[0].sourceRows[0].ref.href, "https://www.seccw.com/document/detail/id/36793.html");
  assert.equal(overview.fields[0].sourceRows[0].ref.index, 1);
});

test("entry detail view model maps multi-page fixture evidence to matching citation rows", () => {
  const entry = multiPageFixture.entry;
  const sourceRows = multiPageFixture.sources[0].publicPages.map((page, index) => ({
    source: { id: multiPageFixture.sources[0].id, title: multiPageFixture.sources[0].title },
    ref: {
      kind: "url",
      index,
      href: page.url,
      sourceTitle: page.title,
      summary: page.rawText
    }
  }));
  const vm = create({
    getState: () => ({ entries: [entry], sources: multiPageFixture.sources }),
    getUiState: () => ({ selectedEntryId: entry.id, activeEntrySourceType: "all" }),
    entryDetailModel: { getVisibleEntrySections: () => [] },
    buildEntrySourceRows: () => sourceRows
  });

  const overview = vm.getCompanyEvidenceOverview(entry);
  const byLabel = new Map(overview.fields.map((field) => [field.label, field]));

  assert.equal(byLabel.get("核心业务").sourceRows[0].ref.href, "https://example.com/business.html");
  assert.equal(byLabel.get("融资历史").sourceRows[0].ref.href, "https://example.com/financing.html");
  assert.equal(byLabel.get("观点").sourceRows[0].ref.href, "https://example.com/investor-view.html");
});

test("entry detail view model keeps legacy source-id-only evidence compatible", () => {
  const entry = {
    id: "entry_company",
    title: "旧证据公司",
    type: "公司",
    sourceIds: ["src_legacy"],
    fieldEvidence: [{
      fieldKey: "summary",
      fieldLabel: "摘要",
      status: "single",
      sources: [{ sourceId: "src_legacy", sourceTitle: "旧来源", quote: "旧证据没有保存 URL。" }]
    }]
  };
  const sourceRows = [
    { source: { id: "src_legacy", title: "旧来源" }, ref: { kind: "url", index: 0, href: "https://example.com/first.html", sourceTitle: "旧来源" } },
    { source: { id: "src_legacy", title: "旧来源" }, ref: { kind: "url", index: 1, href: "https://example.com/second.html", sourceTitle: "旧来源补充" } }
  ];
  const vm = create({
    getState: () => ({ entries: [entry], sources: sourceRows.map((row) => row.source) }),
    getUiState: () => ({ selectedEntryId: entry.id, activeEntrySourceType: "all" }),
    entryDetailModel: { getVisibleEntrySections: () => [] },
    buildEntrySourceRows: () => sourceRows
  });

  const overview = vm.getCompanyEvidenceOverview(entry);

  assert.equal(overview.fields[0].sourceRows[0].ref.href, "https://example.com/first.html");
});
