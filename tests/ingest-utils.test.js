"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const utils = require("../ingest/ingest-utils.js");

test("ingest utils clone and upsert records safely", () => {
  assert.equal(utils.cloneRecord(null), null);
  const original = { id: "a", nested: { value: 1 } };
  const cloned = utils.cloneRecord(original);
  cloned.nested.value = 2;
  assert.equal(original.nested.value, 1);
  const list = [{ id: "a", value: 1 }];
  utils.upsertById(list, { id: "a", value: 2 });
  utils.upsertById(list, { id: "b" }, { prepend: true });
  utils.upsertById(list, { id: "c" });
  utils.upsertById(list, null);
  assert.deepEqual(list.map(({ id }) => id), ["b", "a", "c"]);
  assert.equal(utils.isStaleStateWriteError(new Error("refusing stale content overwrite")), true);
  assert.equal(utils.isStaleStateWriteError("other"), false);
});

test("ingest utils emit pending and completed field progress", () => {
  const state = { entries: [{ id: "e", title: "Acme（中国）", type: "公司", status: "已发布", summary: "old", sections: { CEO: "Old" } }] };
  const draft = { title: "acme", type: "公司", summary: "new", companyIntro: "intro", sections: { CEO: "Alice", 风险: "" } };
  const events = [];
  utils.emitDraftFieldUpdateEvents(state, draft, { reportProgress: (event) => events.push(event) });
  assert.deepEqual(events.map(({ field }) => field), ["摘要", "公司介绍", "CEO"]);
  const pending = [];
  utils.emitDraftFieldPendingEvents(state, draft, { reportProgress: (event) => pending.push(event) }, ["CEO"]);
  assert.deepEqual(pending.map(({ field }) => field), ["摘要", "公司介绍", "CEO"]);
  assert.equal(utils.defaultCompanySectionTitles().length, 16);
  assert.ok(utils.defaultCompanySectionTitles().includes("技术与产品壁垒"));
  assert.ok(utils.defaultCompanySectionTitles().includes("竞争格局与差异化"));
  assert.deepEqual(utils.defaultCompanySectionTitles(["自定义", ""]), ["自定义"]);
  utils.emitDraftFieldUpdateEvents(state, null, {});
  utils.emitDraftFieldPendingEvents(state, null, {});
});

test("ingest utils detect active duplicate source usage by entries or drafts", () => {
  const source = { id: "s", usedBy: ["e", "missing"] };
  assert.equal(utils.sourceHasActiveUsageForType({ entries: [{ id: "e", type: "公司" }] }, source, "公司"), true);
  assert.equal(utils.sourceHasActiveUsageForType({ entries: [], drafts: [{ type: "行业", sourceIds: ["s"] }] }, source, "行业"), true);
  assert.equal(utils.sourceHasActiveUsageForType({}, {}, "公司"), false);
  assert.equal(utils.normalizeEntryTypeOption("人物"), "人物");
  assert.equal(utils.normalizeEntryTypeOption("bad"), "公司");
});

test("ingest utils normalize and dedupe public page identities", () => {
  assert.equal(utils.normalizePageIdentity({ url: "https://EXAMPLE.com/a/?utm_source=x#top" }), "https://example.com/a");
  assert.equal(utils.normalizePageIdentity({ url: "bad///" }), "bad");
  assert.equal(utils.normalizePageIdentity({ title: " Page " }), "page");
  assert.equal(utils.normalizePageIdentity({}), "");
  const pages = utils.dedupePublicPages([
    { url: "https://example.com/a?utm_source=x" }, { url: "https://example.com/a" }, { title: "Page" }, { title: "Page" }, {}
  ]);
  assert.equal(pages.length, 2);
});

test("ingest utils merge paths, plans, errors and timing metadata", () => {
  assert.equal(utils.appendMaterialPaths("a ; b", ["b", " c ", ""]), "a ; b ; c");
  assert.deepEqual(utils.mergeMaterialResearchPlan({ queries: [{ query: "q1" }] }, [
    { query: "q1" }, { query: "q2", section: "CEO", key: "ceo" }, { query: "" }
  ]).queries, [{ query: "q1" }, { section: "CEO", key: "ceo", query: "q2" }]);
  assert.match(utils.shortenExtractionError("LibreOffice missing"), /Word 文档/);
  assert.match(utils.shortenExtractionError("Docling crashed"), /Docling/);
  assert.equal(utils.shortenExtractionError(""), "文件解析失败");
  assert.deepEqual(utils.timingMeta("", {
    companyName: "Acme", title: "memo", originalPath: "/memo", text: "abc", publicPages: [{}]
  }, { stage: "done" }), {
    companyName: "Acme", sourceTitle: "memo", sourcePath: "/memo", textLength: 3, publicPageCount: 1, stage: "done"
  });
});
