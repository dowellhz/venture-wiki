const test = require("node:test");
const assert = require("node:assert/strict");

const entrySurfaceApi = require("../frontend/app-entry-surface-controller.js");

function createController(overrides = {}) {
  const calls = [];
  const controller = entrySurfaceApi.create({
    entryDetailViewModel: {
      getLiveEntryUpdates: (entryId) => entryId === "entry_1" ? [{ field: "简介" }, { field: "风险" }] : []
    },
    entryDetailPageController: {
      renderEntryDetailFromLiveUpdate: () => calls.push(["renderEntryDetailFromLiveUpdate"]),
      flushDeferredEntryDetailRender: () => calls.push(["flushDeferredEntryDetailRender"])
    },
    entryDetailController: {
      rebuildResearchGraph: async (entryId) => {
        calls.push(["rebuildResearchGraph", entryId]);
        return { ok: true };
      }
    },
    entryQaView: {
      renderEntryQaFloat: (entry) => `qa:${entry.id}`
    },
    getCurrentView: () => "wiki",
    getWikiDirectoryType: () => "公司",
    renderEntryDetail: (options) => `entry:${options.id}`,
    renderUsCompanyDirectory: (options) => `us:${options.id}`,
    renderBreadcrumb: (items) => `breadcrumb:${items.at(-1).label}`,
    escapeHtml: (value) => String(value).replace(/</g, "&lt;"),
    alertUser: (message) => calls.push(["alert", message]),
    ...overrides
  });
  return { controller, calls };
}

test("app entry surface renders live entry banner only when updates exist", () => {
  const { controller } = createController();

  assert.match(controller.renderLiveEntryBanner("entry_1"), /已生成 2 个字段/);
  assert.equal(controller.renderLiveEntryBanner("entry_2"), "");
});

test("app entry surface selects US or wiki entry surface", () => {
  const { controller: wikiController } = createController();
  const { controller: usController } = createController({ getCurrentView: () => "us" });

  assert.equal(wikiController.renderCurrentEntrySurface({ id: "entry_1" }), "entry:entry_1");
  assert.equal(usController.renderCurrentEntrySurface({ id: "us_1" }), "us:us_1");
});

test("app entry surface renders missing entry placeholder", () => {
  const { controller } = createController();

  const html = controller.renderMissingEntryDetail("bad<id>");

  assert.match(html, /breadcrumb:公司/);
  assert.match(html, /bad&lt;id>/);
});

test("app entry surface alerts when research graph rebuild fails", async () => {
  const { controller, calls } = createController({
    entryDetailController: {
      rebuildResearchGraph: async () => ({ ok: false, error: "超时" })
    }
  });

  const result = await controller.rebuildResearchGraph("entry_1");

  assert.deepEqual(result, { ok: false, error: "超时" });
  assert.deepEqual(calls, [["alert", "研究图谱重建失败：超时"]]);
});

test("app entry surface delegates page and qa helpers", () => {
  const { controller, calls } = createController();

  assert.equal(controller.renderEntryQaFloat({ id: "entry_1" }), "qa:entry_1");
  controller.renderEntryDetailFromLiveUpdate();
  controller.flushDeferredEntryDetailRender();

  assert.deepEqual(calls, [
    ["renderEntryDetailFromLiveUpdate"],
    ["flushDeferredEntryDetailRender"]
  ]);
});
