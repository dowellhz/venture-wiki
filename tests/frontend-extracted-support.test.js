"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const entryAction = require("../frontend/entry-action-support.js");
const entrySource = require("../frontend/entry-source-view-support.js");
const entryVersion = require("../frontend/entry-version-support.js");
const ingestConfig = require("../frontend/ingest-view-model-config.js");
const appShell = require("../frontend/app-shell-support.js");
const personSeeded = require("../frontend/person-directory-seeded-person-support.js");
const companyPage = require("../frontend/company-directory-page-controller-support.js");

test("entry action support resolves compact and US entries", () => {
  const access = entryAction.createStateAccess({
    getState: () => ({ entries: [{ id: "cn", type: "公司" }], usCompanyEntries: [{ companyId: "us_1", type: "公司" }] }),
    getDisplayState: () => ({ entries: [{ id: "display", type: "人物" }] })
  });
  assert.equal(access.findEntry("display").id, "display");
  assert.equal(access.findEntry("us_1").companyId, "us_1");
  assert.equal(access.isUsCompanyEntry({ id: "x", type: "公司", tags: ["US"] }), true);
  assert.equal(access.isLikelyUsCompanyId("us_company_1"), true);
});

test("entry source support renders and dedupes references", () => {
  const escapeHtml = (value) => String(value);
  assert.equal(entrySource.entryReferencePrefix("人物"), "P");
  assert.equal(entrySource.entrySourceOrdinal({ sourceIds: ["s1"] }, { id: "s1" }), 1);
  assert.match(entrySource.renderCitationReference({ kind: "file", href: "/a", label: "A" }, { escapeHtml }), /download/);
  const rows = [{ source: { id: "s1" }, ref: { href: "a" } }, { source: { id: "s1" }, ref: { href: "a" } }];
  assert.equal(entrySource.dedupeSourceRows({}, rows, () => "C001-01").length, 1);
  assert.equal(entrySource.isUsCompanyEntry({ type: "公司", origin: "us_company_radar" }), true);
});

test("entry source support formats timestamps as date-only labels", () => {
  assert.equal(entrySource.formatSourceDateLabel("2026-07-18 14:14:38"), "2026-07-18");
  assert.equal(entrySource.formatSourceDateLabel("2026年7月8日 14:14"), "2026-07-08");
  assert.equal(entrySource.formatSourceDateLabel(""), "");
});

test("entry version support chooses native endpoints and navigation", () => {
  const identity = entryVersion.createIdentity({
    getState: () => ({ usCompanyEntries: [{ companyId: "native" }] }),
    getVersionStates: () => ({ entryVersions: [{ id: "v1", companyId: "native" }], fieldVersions: [] }),
    pageSize: 20
  });
  assert.match(identity.entryVersionsUrl("native", 20), /api\/us-company\/versions.*offset=20/);
  assert.match(identity.entryVersionUrl("v1"), /api\/us-company\/version/);
  let selected = "";
  entryVersion.selectPublishedEntryRoute({}, (id) => { selected = id; }, "e1");
  assert.equal(selected, "e1");
});

test("ingest view config normalizes templates forms and optional setter", () => {
  assert.equal(ingestConfig.selectedIndustryResearchTemplate("bad"), "industry_overview");
  assert.equal(ingestConfig.industryResearchTemplateLabel("technical"), "技术研究");
  assert.equal(ingestConfig.getIngestFormConfig("bad").formId, "companyIngestForm");
  assert.doesNotThrow(() => ingestConfig.createSelectedDraftSetter(null)("draft"));
});

test("app shell support preserves loaded detail and linked sources", () => {
  const current = {
    entries: [{ id: "e1", title: "Acme", companyIntro: "detail", sourceIds: ["s1"] }],
    sources: [{ id: "s1", title: "source" }]
  };
  const next = { entries: [{ id: "e1", title: "Acme", __compact: true }], sources: [] };
  const merged = appShell.preserveLoadedEntryDetails(next, current);
  assert.equal(merged.entries[0].companyIntro, "detail");
  assert.equal(merged.sources[0].id, "s1");
  assert.equal(appShell.defaultShouldHydrateAuxiliaryForView("admin"), true);
  assert.equal(appShell.defaultShouldHydrateAuxiliaryForView("wiki"), false);
});

test("seeded person support cleans names sections and stable ids", () => {
  assert.equal(personSeeded.cleanPersonName(" 是 张三负责业务 "), "张三");
  assert.equal(personSeeded.isUsablePersonName("张三"), true);
  assert.equal(personSeeded.isUsablePersonName("某公司CEO"), false);
  assert.equal(personSeeded.aggregateCompanySectionItems([
    { companyName: "Acme", text: "动态[A1]" }, { companyName: "Acme", text: "动态[A1]" }
  ]), "Acme：动态");
  assert.equal(personSeeded.stableSlug("张三"), personSeeded.stableSlug(" 张 三 "));
});

test("company page support reads cache and converts failures to error state", async () => {
  const warnings = [];
  const readers = companyPage.createReaders({
    dataService: {
      readCompanyPageState: async () => { throw new Error("failed"); },
      readTypePageState: async () => { throw new Error("failed type"); },
      buildCompanyRoute: () => ({ type: "公司" })
    },
    routeService: { getRouteState: () => ({ status: "ready", data: { page: { total: 1 } } }) },
    getWikiDirectoryType: () => "公司",
    logger: { warn: (...args) => warnings.push(args) },
    createDirectoryPageState: (value) => value
  });
  assert.equal(readers.readCachedCompanyPageState().page.total, 1);
  assert.equal((await readers.safeReadCompanyPageState()).status, "error");
  assert.equal((await readers.safeReadTypePageState("人物")).status, "error");
  assert.equal(warnings.length, 2);
});
