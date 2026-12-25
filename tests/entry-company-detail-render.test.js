"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { JSDOM } = require("jsdom");
const { create } = require("../frontend/entry-relation-controller.js");
const relationView = require("../frontend/entry-relation-view.js");
const relationModel = require("../frontend/entry-relation-view-model.js");
const similarityView = require("../frontend/company-similarity-view.js");
const similarityModel = require("../frontend/company-similarity-view-model.js");
const { appendSimilarityReferences } = require("../frontend/entry-source-similarity-reference-decorator.js");

function mountCompany() {
  const dom = new JSDOM(`
    <article id="entryDetail"><textarea>正在编辑</textarea></article>
    <aside id="entryTrace"><section class="entry-trace-section"></section></aside>
  `);
  const documentRef = dom.window.document;
  const requests = {};
  const state = { selectedId: "c1", renders: 0 };
  const controller = create({
    apiBase: "/",
    apiClient: {
      requestJson: (url) => {
        const request = Promise.withResolvers();
        requests[url.split("?")[0]] = request;
        return request.promise;
      }
    },
    documentRef,
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => state.selectedId,
    renderEntryDetail: () => { state.renders += 1; },
    view: relationView.create(),
    viewModel: relationModel.create(),
    similarityView: similarityView.create(),
    similarityViewModel: similarityModel.create(),
    appendSimilarityReferences
  });
  const query = (selector) => documentRef.querySelector(selector);
  const sections = controller.renderEntryRelations({ id: state.selectedId, type: "公司" });
  query("#entryDetail").insertAdjacentHTML("beforeend", sections);
  return { requests, query, state, documentRef };
}

test("company detail updates three independent sections and citations without redrawing the article", async () => {
  const { requests, query, state, documentRef } = mountCompany();
  const editor = query("textarea");
  editor.focus();
  requests["/api/company-similarity"].resolve({
    ok: true, items: [{ company: { id: "c2", title: "相似企业" }, matchPercent: 85 }],
    references: [{ title: "来源文章", url: "https://example.org/source" }]
  });
  await new Promise((resolve) => setImmediate(resolve));
  const similarity = query("#similar-companies");
  assert.match(similarity.textContent, /相似企业/);
  assert.equal(query("#entryTrace .similarity-reference-list a").textContent, "来源文章");
  requests["/api/content-relations/entity"].resolve({
    ok: true, total: 1,
    incoming: [{ displayEligible: true, target: { label: "相关人物", refType: "wiki_entry", refId: "p1" } }]
  });
  requests["/api/content-relations/recommendations"].resolve({
    ok: true, items: [{ title: "报告", candidateRefId: "r1", candidateRefType: "wiki_entry" }]
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(query("#entry-relations").textContent, /相关人物/);
  assert.match(query("#entry-recommendations").textContent, /报告/);
  assert.equal(query("#similar-companies"), similarity);
  assert.equal(documentRef.activeElement, editor);
  assert.equal(state.renders, 0);
});

test("late company responses leave the article alone after navigation", async () => {
  const { requests, query, state } = mountCompany();
  const before = query("body").innerHTML;
  state.selectedId = "c2";
  for (const request of Object.values(requests)) request.resolve({ ok: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(query("body").innerHTML, before);
  assert.equal(state.renders, 0);
});

test("empty company responses remove only the loading sections", async () => {
  const { requests, query, state } = mountCompany();
  for (const request of Object.values(requests)) request.resolve({ ok: true });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(query("#entryDetail section"), null);
  assert.ok(query("textarea"));
  assert.equal(state.renders, 0);
});
