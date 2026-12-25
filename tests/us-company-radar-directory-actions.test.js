const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/us-company/radar-action-controller.js");

test("US directory actions sync URL state", () => {
  const calls = [];
  const controller = create({
    usCompanyRadarViewModel: {
      setDirectoryPage: (page) => calls.push(["page", page]),
      setDirectoryLayout: (layout) => calls.push(["layout", layout]),
      getRenderState: () => ({ status: { config: {} } })
    },
    renderUsCompanyDirectory: () => calls.push(["render"]),
    syncUrlState: () => calls.push(["sync"])
  });

  controller.setUsCompanyDirectoryPage(2);
  controller.setUsCompanyDirectoryLayout("list");

  assert.deepEqual(calls, [
    ["page", 2],
    ["sync"],
    ["render"],
    ["layout", "list"],
    ["sync"],
    ["render"]
  ]);
});

test("US directory category action clears selected detail", () => {
  const calls = [];
  const controller = create({
    usCompanyRadarViewModel: {
      clearCompanyDetail: () => calls.push(["clear-detail"]),
      setDirectoryCategory: (category) => calls.push(["category", category]),
      getRenderState: () => ({ status: { config: {} } })
    },
    renderUsCompanyDirectory: () => calls.push(["render"]),
    syncUrlState: () => calls.push(["sync"])
  });

  controller.setUsCompanyDirectoryCategory("AI 与智能化");

  assert.deepEqual(calls, [
    ["clear-detail"],
    ["category", "AI 与智能化"],
    ["sync"],
    ["render"]
  ]);
});

test("US company detail open syncs route and merges payload", async () => {
  const calls = [];
  const merged = [];
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      requestJson: async (url) => {
        calls.push(["request", url]);
        return { ok: true, company: { id: "us_omen_ai" }, entry: { id: "us_omen_ai" }, sources: [{ id: "source_1" }] };
      }
    },
    usCompanyRadarViewModel: {
      getRenderState: () => ({ status: { config: {} } }),
      shouldHydrate: () => false,
      beginCompanyDetail: (id, options) => calls.push(["begin", id, options]),
      applyCompanyDetail: (payload) => calls.push(["apply", payload.company.id]),
      failCompanyDetail: () => {}
    },
    renderUsCompanyDirectory: () => calls.push(["render"]),
    syncUrlState: () => calls.push(["sync"]),
    mergeUsCompanyDetailPayload: (payload) => merged.push(payload.sources[0].id),
    getCurrentView: () => "us"
  });

  await controller.openUsCompanyDetail("us_omen_ai", { loadingCompanyTitle: "Omen AI" });

  assert.deepEqual(merged, ["source_1"]);
  assert.deepEqual(calls, [
    ["begin", "us_omen_ai", { loadingCompanyTitle: "Omen AI" }],
    ["sync"],
    ["render"],
    ["request", "/api/us-company/detail?id=us_omen_ai&view=page"],
    ["apply", "us_omen_ai"],
    ["sync"],
    ["render"]
  ]);
});

test("US company detail open is idempotent for already loaded company", async () => {
  const calls = [];
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      requestJson: async (url) => {
        calls.push(["request", url]);
        return { ok: true, company: { id: "us_omen_ai" } };
      }
    },
    usCompanyRadarViewModel: {
      getRenderState: () => ({
        selectedCompanyId: "us_omen_ai",
        selectedCompanyDetail: { company: { id: "us_omen_ai" } },
        selectedCompanyLoading: false
      }),
      shouldHydrate: () => false,
      beginCompanyDetail: (id) => calls.push(["begin", id]),
      applyCompanyDetail: () => calls.push(["apply"]),
      failCompanyDetail: () => {}
    },
    renderUsCompanyDirectory: () => calls.push(["render"]),
    syncUrlState: () => calls.push(["sync"]),
    getCurrentView: () => "us"
  });

  await controller.openUsCompanyDetail("us_omen_ai");

  assert.deepEqual(calls, [["sync"]]);
});

test("US company detail submits source URLs and applies rebuilt detail", async () => {
  const calls = [];
  const textarea = { value: "https://acme.test/about" };
  const controller = create({
    apiBase: "http://localhost",
    apiClient: {
      postJson: async (url, payload) => {
        calls.push(["post", url, payload]);
        return {
          ok: true,
          accepted: 1,
          message: "已新增 1 个来源并重建海外公司档案。",
          detail: { company: { id: "us_1" }, entry: { id: "us_1" }, sources: [{ id: "source_1" }] }
        };
      }
    },
    usCompanyRadarViewModel: {
      beginAction: (action) => calls.push(["begin", action]),
      applyActionStatus: () => calls.push(["status"]),
      applyCompanyDetail: (detail) => calls.push(["detail", detail.company.id]),
      failAction: () => {},
      getRenderState: () => ({ selectedCompanyId: "us_1" })
    },
    documentRef: {
      querySelector: (selector) => selector === '[data-us-company-source-urls="us_1"]' ? textarea : null
    },
    renderUsCompanyDirectory: () => calls.push(["render"]),
    mergeUsCompanyDetailPayload: () => calls.push(["merge"]),
    hydrateAuditEvents: async () => calls.push(["audit"])
  });

  await controller.supplementUsCompanySources("us_1");

  const post = calls.find(([type]) => type === "post");
  assert.equal(post[1], "/api/us-company/sources/supplement");
  assert.equal(post[2].urlText, "https://acme.test/about");
  assert.equal(calls.some(([type]) => type === "merge"), true);
  assert.equal(calls.some(([type]) => type === "detail"), true);
});

test("back and rapid A-B-A navigation ignore superseded detail successes and failures", async () => {
  const vm = require("../frontend/us-company/radar-view-model.js").create();
  const reads = [], events = [];
  const controller = create({
    apiBase: "http://localhost", usCompanyRadarViewModel: vm, getCurrentView: () => "us",
    apiClient: { requestJson(_url, { signal }) {
      const read = Promise.withResolvers();
      reads.push({ ...read, signal });
      return read.promise;
    } },
    renderUsCompanyDirectory: () => events.push("paint"),
    syncUrlState: () => events.push("url"),
    mergeUsCompanyDetailPayload: (payload) => events.push(payload.company.name)
  });
  vm.setDirectoryPage(3);
  const open = (id) => controller.openUsCompanyDetail(id);
  const detail = (name) => ({ ok: true, company: { id: "A", name } });
  const first = open("A");
  controller.setUsCompanyDirectoryCategory("");
  assert.equal(reads[0].signal.aborted, true);
  events.length = 0;
  reads[0].resolve(detail("stale"));
  await first;
  assert.deepEqual(events, []);
  assert.equal(vm.getRenderState().selectedCompanyId, "");
  assert.equal(vm.getRenderState().directoryPage, 3);
  const a = open("A"), b = open("B"), last = open("A");
  reads[3].resolve(detail("latest"));
  await last;
  events.length = 0;
  reads[1].resolve(detail("old"));
  reads[2].reject(new Error("obsolete"));
  await Promise.all([a, b]);
  assert.deepEqual(events, []);
  assert.equal(vm.getRenderState().selectedCompanyDetail.company.name, "latest");
  controller.closeUsCompanyDetail();
  await open("A");
  assert.equal(reads.length, 4);
  assert.equal(vm.getRenderState().selectedCompanyLoading, false);
});
