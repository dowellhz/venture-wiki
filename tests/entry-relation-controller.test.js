"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { create, relationRefType, supportsCompanySimilarity } = require("../frontend/entry-relation-controller.js");

test("entry relation controller hydrates once and rerenders the selected entry", async () => {
  let resolveRequest;
  let renderCount = 0;
  const controller = create({
    apiBase: "http://127.0.0.1:1234",
    apiClient: {
      requestJson: () => new Promise((resolve) => {
        resolveRequest = resolve;
      })
    },
    getCurrentView: () => "wiki",
    getSelectedEntryId: () => "entry_1",
    renderEntryDetail: () => {
      renderCount += 1;
    },
    viewModel: {
      buildGroups: (payload) => payload.groups || []
    },
    view: {
      render: (_entry, state) => state.status
    }
  });

  assert.equal(controller.renderEntryRelations({ id: "entry_1" }), "loading");
  assert.equal(controller.renderEntryRelations({ id: "entry_1" }), "loading");
  resolveRequest({ ok: true, total: 0, groups: [] });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(renderCount, 1);
  assert.equal(controller.renderEntryRelations({ id: "entry_1" }), "loaded");
  assert.equal(controller.getResource("entry_1").status, "ready");
});

test("entry relation controller stays hidden when the relation API is unavailable", () => {
  const controller = create({
    apiBase: "",
    view: {
      render: () => "should-not-render"
    }
  });

  assert.equal(controller.renderEntryRelations({ id: "entry_1" }), "");
});

test("entry relation controller queries native US companies by their canonical ref type", async () => {
  let requested = "";
  const controller = create({
    apiBase: "http://127.0.0.1:1234",
    apiClient: {
      requestJson: async (url) => {
        requested = url;
        return { ok: true, total: 0 };
      }
    },
    view: { render: (_entry, state) => state.status }
  });

  assert.equal(relationRefType({ id: "us_1", type: "US公司" }), "us_company");
  controller.renderEntryRelations({ id: "us_1", type: "US公司" });
  await new Promise((resolve) => setImmediate(resolve));

  assert.match(requested, /refType=us_company/);
  assert.equal(controller.getResource("us_1", "us_company").status, "ready");
});

test("entry relation controller rerenders the selected native US company", async () => {
  let renderCount = 0;
  const controller = create({
    apiBase: "http://127.0.0.1:1234",
    apiClient: { requestJson: async () => ({ ok: true, total: 0 }) },
    getCurrentView: () => "us",
    getSelectedUsCompanyId: () => "us_1",
    renderEntryDetail: () => { renderCount += 1; },
    view: { render: (_entry, state) => state.status }
  });

  controller.renderEntryRelations({ id: "us_1", type: "公司", __usCompanyEntryLike: true });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(renderCount, 2);
  assert.equal(controller.getResource("us_1", "us_company").status, "ready");
});

test("entry relation controller replaces its own US detail section after hydration", async () => {
  let replacement = "";
  const section = {
    dataset: { entryId: "us_1" },
    set outerHTML(value) { replacement = value; }
  };
  const controller = create({
    apiBase: "http://127.0.0.1:1234",
    apiClient: { requestJson: async () => ({ ok: true, total: 0 }) },
    documentRef: { querySelector: () => section },
    viewModel: { buildGroups: () => [] },
    view: {
      render: (_entry, state) => `<section id="entry-relations" data-entry-id="us_1">${state.status}</section>`
    }
  });

  controller.renderEntryRelations({ id: "us_1", type: "公司", usCompanyNative: true });
  await new Promise((resolve) => setImmediate(resolve));

  assert.match(replacement, />ready<\/section>/);
});

test("native US companies use the isolated overseas similarity corpus", async () => {
  const requests = [];
  const entry = { id: "us_1", type: "公司", usCompanyNative: true };
  const controller = create({
    apiBase: "http://127.0.0.1:1234",
    apiClient: {
      requestJson: async (url) => {
        requests.push(url);
        return { ok: true, total: 0 };
      }
    },
    view: { render: () => "relations" },
    similarityView: { render: () => "similarity" }
  });

  assert.equal(supportsCompanySimilarity(entry), true);
  assert.equal(controller.renderEntryRelations(entry), "relationssimilarity");
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(requests.length, 2);
  assert.equal(requests.some((url) => url.includes("/api/content-relations/entity?refType=us_company")), true);
  assert.equal(requests.some((url) => url.includes("/api/company-similarity?entryId=us_1&refType=us_company")), true);
});

test("entry relation controller loads similar companies separately for company entries", async () => {
  const requests = [];
  const controller = create({
    apiBase: "http://127.0.0.1:1234",
    apiClient: {
      requestJson: async (url) => {
        requests.push(url);
        if (url.startsWith("/api/company-similarity")) {
          return { ok: true, items: [{ company: { id: "company_2", title: "相似公司" }, scorePercent: 80 }] };
        }
        return { ok: true, total: 0, outgoing: [], incoming: [] };
      }
    },
    view: { render: () => "relations" },
    similarityViewModel: { normalizeItems: (payload) => payload.items || [] },
    similarityView: { render: (_entry, state) => `similarity:${state.status}` }
  });

  assert.equal(controller.renderEntryRelations({ id: "company_1", type: "公司" }), "relationssimilarity:idle");
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(requests.some((url) => url.startsWith("/api/company-similarity?entryId=company_1&refType=wiki_entry")), true);
  assert.equal(requests.some((url) => url.includes("&limit=10")), true);
  assert.equal(controller.renderEntryRelations({ id: "company_1", type: "公司" }), "relationssimilarity:ready");
});

test("entry relation controller force refreshes the canonical resource after an entry write", async () => {
  let requestCount = 0;
  const controller = create({
    apiBase: "http://127.0.0.1:1234",
    apiClient: {
      requestJson: async () => ({ ok: true, revision: `revision_${++requestCount}`, total: 0 })
    },
    view: { render: () => "relations" }
  });
  const entry = { id: "person_1", type: "人物" };

  controller.renderEntryRelations(entry);
  await new Promise((resolve) => setImmediate(resolve));
  await controller.refresh(entry);

  assert.equal(requestCount, 2);
  assert.equal(controller.getResource("person_1").data.revision, "revision_2");
});
