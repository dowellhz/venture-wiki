const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/entry-source-view.js");
const {
  decorate
} = require("../frontend/entry-source-similarity-reference-decorator.js");

test("entry source view uses person reference prefix instead of company fallback", () => {
  const view = create({
    getState: () => ({
      entries: [
        { id: "company_1", type: "公司", title: "飞捷科思" },
        { id: "person_1", type: "人物", title: "张立华", sourceIds: ["src_1"] },
        { id: "person_2", type: "人物", title: "孙天祥", sourceIds: ["src_2"] }
      ]
    })
  });

  const person = { id: "person_1", type: "人物", title: "张立华", sourceIds: ["src_1"] };
  assert.equal(view.entryReferenceCode(person), "P001");
  assert.equal(view.sourceReferenceCode(person, { id: "src_1" }, { kind: "url", index: 0 }), "P001-01-P1");
});

test("entry source view keeps company reference prefix stable", () => {
  const view = create({
    getState: () => ({
      entries: [
        { id: "company_1", type: "公司", title: "飞捷科思", sourceIds: ["src_1"] },
        { id: "person_1", type: "人物", title: "张立华" }
      ]
    })
  });

  const company = { id: "company_1", type: "公司", title: "飞捷科思", sourceIds: ["src_1"] };
  assert.equal(view.entryReferenceCode(company), "C001");
  assert.equal(view.sourceReferenceCode(company, { id: "src_1" }, { kind: "file" }), "C001-01-F");
});

test("company source chips and table each resolve the directory number once per render", () => {
  let reads = 0;
  const entry = { id: "c2", type: "公司", sourceIds: ["s1"] };
  const entries = [entry];
  const trace = {};
  const rows = Array.from({ length: 60 }, (_, index) => ({
    source: { id: "s1" },
    ref: { kind: "url", index, href: `https://example.org/${index}` }
  }));
  const view = create({
    $: () => trace,
    getState: () => { reads += 1; return { entries }; },
    entryDetailViewModel: {
      getEntrySourceRows: () => [rows[0], ...rows],
      getEntryDetailState: () => ({ sourceRows: rows, filteredSourceRows: rows, tabs: [] }),
      getPendingSourceUrls: () => []
    }
  });
  const chips = view.renderEntrySourceChips(entry, { limit: 4 });
  assert.equal(reads, 1);
  assert.match(chips, /href="#source-C001-01-P4"/);
  assert.doesNotMatch(chips, /P5/);
  view.renderEntryReferences(entry);
  assert.equal(reads, 2);
  assert.match(trace.innerHTML, /id="source-C001-01-P4"/);
  assert.match(trace.innerHTML, /id="source-C001-01-P60"/);
  entries.push({ id: "c1", type: "公司" });
  assert.match(view.renderEntrySourceChips(entry), /href="#source-C002-01-P1"/);
});

test("entry source view uses independent US company reference numbers", () => {
  const entries = [
    { id: "company_1", type: "公司", title: "飞捷科思", sourceIds: ["src_cn"] },
    { id: "entry_us_001", type: "公司", title: "Alpha US", tags: ["US"], sourceIds: ["src_us_1"] },
    { id: "entry_us_030", type: "公司", title: "XCures", tags: ["US", "US雷达"], sourceIds: ["src_us_30"] },
    ...Array.from({ length: 28 }, (_, index) => ({
      id: `entry_us_${String(index + 2).padStart(3, "0")}`,
      type: "公司",
      title: `US Company ${index + 2}`,
      tags: ["US"],
      sourceIds: [`src_us_${index + 2}`]
    }))
  ];
  const view = create({
    getState: () => ({ entries })
  });

  const company = entries[0];
  const usCompany = entries.find((entry) => entry.id === "entry_us_030");

  assert.equal(view.entryReferenceCode(company), "C001");
  assert.equal(view.entryReferenceCode(usCompany), "US030");
  assert.equal(view.sourceReferenceCode(usCompany, { id: "src_us_30" }, { kind: "url", index: 0 }), "US030-1");
});

test("entry source view numbers US companies from dedicated state refs", () => {
  const view = create({
    getState: () => ({
      entries: [
        { id: "company_1", type: "公司", title: "飞捷科思", sourceIds: ["src_cn"] }
      ],
      usCompanyEntries: [
        { entryId: "entry_us_001", title: "Alpha US", data: { sourceIds: ["src_us_1"] } },
        { entryId: "entry_us_002", title: "Beta US", data: { sourceIds: ["src_us_2"] } },
        { entryId: "entry_us_003", title: "Gamma US", data: { sourceIds: ["src_us_3"] } }
      ]
    })
  });
  const usCompany = {
    id: "entry_us_003",
    type: "公司",
    title: "Gamma US",
    origin: "us_company_radar",
    sourceIds: ["src_us_3"]
  };

  assert.equal(view.entryReferenceCode(usCompany), "US003");
  assert.equal(view.sourceReferenceCode(usCompany, { id: "src_us_3" }, { kind: "url", index: 0 }), "US003-1");
});

test("entry source view prefers explicit native US reference code", () => {
  const view = create({
    getState: () => ({
      entries: []
    })
  });
  const usCompany = {
    id: "us_native_30",
    type: "公司",
    title: "Native US",
    origin: "us_company_radar",
    referenceCode: "US030",
    sourceIds: ["us_native_30:source_1"]
  };

  assert.equal(view.entryReferenceCode(usCompany), "US030");
  assert.equal(view.sourceReferenceCode(usCompany, { id: "us_native_30:source_1" }, { kind: "url", index: 0 }), "US030-1");
});

test("entry source rows show date only and use a neutral delete button", () => {
  const entry = { id: "company_1", type: "公司", title: "测试公司", sourceIds: ["src_1"] };
  const view = create({
    getState: () => ({ entries: [entry] }),
    escapeHtml: (value) => String(value || ""),
    formatSourceTimestamp: () => "2026-07-18 14:14:38",
    shortenCitationUrl: (value) => value
  });

  const html = view.renderEntrySourceRow(entry, {
    source: { id: "src_1", title: "测试来源", createdAt: "2026-07-18T14:14:38+08:00" },
    ref: { kind: "url", index: 0, href: "https://example.com/source" }
  });

  assert.match(html, />2026-07-18<\/td>/);
  assert.doesNotMatch(html, /14:14:38/);
  assert.match(html, /source-remove-button/);
  assert.doesNotMatch(html, /danger-button/);
});

test("entry source view appends similarity citations below the regular citation list", () => {
  const trace = { innerHTML: "" };
  const traceSection = {
    appended: "",
    querySelector: () => null,
    insertAdjacentHTML: (_position, html) => { traceSection.appended = html; }
  };
  const entry = { id: "us_1", type: "公司", title: "Alpha", usCompanyNative: true };
  const baseView = create({
    $: () => trace,
    entryDetailViewModel: {
      getEntryDetailState: () => ({
        sourceRows: [],
        tabs: [],
        filteredSourceRows: []
      }),
      getPendingSourceUrls: () => []
    }
  });
  const previousDocument = global.document;
  global.document = { querySelector: () => traceSection };
  const view = decorate(baseView, {
    getSimilarityReferences: () => [{
      companyId: "us_2",
      companyTitle: "Beta",
      title: "Beta product page",
      url: "https://beta.example/product"
    }]
  });

  try {
    view.renderEntryReferences(entry);
  } finally {
    global.document = previousDocument;
  }

  assert.match(trace.innerHTML, /引用来源/);
  assert.match(traceSection.appended, /相似公司引用依据/);
  assert.match(traceSection.appended, /https:\/\/beta\.example\/product/);
});
