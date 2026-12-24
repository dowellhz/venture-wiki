const test = require("node:test");
const assert = require("node:assert/strict");

const sourceActionsApi = require("../frontend/app-entry-source-actions-controller.js");

function createController(overrides = {}) {
  const calls = [];
  const controller = sourceActionsApi.create({
    queryAll: () => [{ value: " https://a.example " }, { value: "" }, { value: "https://b.example" }],
    cssEscape: (value) => `escaped-${value}`,
    entryDetailModel: {
      buildEntrySourceRows: (sources, deps) => ({ sources, deps })
    },
    entrySharedModel: {
      entryDetailModelDeps: (entry) => ({ entryId: entry?.id || "" })
    },
    entryDetailViewModel: {
      setEntrySourceTypeFilter: (type) => calls.push(["setEntrySourceTypeFilter", type]),
      setPendingSourceUrls: (entryId, values) => calls.push(["setPendingSourceUrls", entryId, values]),
      clearPendingSourceUrls: (entryId) => calls.push(["clearPendingSourceUrls", entryId])
    },
    entrySourceView: {
      renderEntrySourceChips: (entry) => `chips:${entry.id}`,
      sourceReferenceCode: (_entry, source, ref) => `src:${source.id}:${ref}`,
      entryReferenceCode: (entry) => `entry:${entry.id}`
    },
    entrySourceManager: {
      commitPendingEntrySources: async (entryId, options) => {
        calls.push(["commitPendingEntrySources", entryId, options]);
        return { ok: true };
      },
      ensureTrailingUrlInput: (entryId) => calls.push(["ensureTrailingUrlInput", entryId]),
      ensureTrailingFileInput: (entryId) => calls.push(["ensureTrailingFileInput", entryId])
    },
    renderEntryDetail: () => calls.push(["renderEntryDetail"]),
    ...overrides
  });
  return { controller, calls };
}

test("app entry source actions builds source rows with shared deps", () => {
  const { controller } = createController();

  assert.deepEqual(controller.buildEntrySourceRows([{ id: "source_1" }], { id: "entry_1" }), {
    sources: [{ id: "source_1" }],
    deps: { entryId: "entry_1" }
  });
});

test("app entry source actions updates source type filter and rerenders", () => {
  const { controller, calls } = createController();

  controller.setEntrySourceTypeFilter("web");

  assert.deepEqual(calls, [["setEntrySourceTypeFilter", "web"], ["renderEntryDetail"]]);
});

test("app entry source actions commits pending urls and clears them on success", async () => {
  const { controller, calls } = createController();

  const result = await controller.commitPendingEntrySources("entry_1", { force: true });

  assert.deepEqual(result, { ok: true });
  assert.deepEqual(calls, [
    ["setPendingSourceUrls", "entry_1", ["https://a.example", "https://b.example"]],
    ["commitPendingEntrySources", "entry_1", { force: true }],
    ["clearPendingSourceUrls", "entry_1"]
  ]);
});

test("app entry source actions delegates source render helpers", () => {
  const { controller } = createController();

  assert.equal(controller.renderEntrySourceChips({ id: "entry_1" }), "chips:entry_1");
  assert.equal(controller.sourceReferenceCode({}, { id: "source_1" }, "A"), "src:source_1:A");
  assert.equal(controller.entryReferenceCode({ id: "entry_1" }), "entry:entry_1");
});

test("app entry source actions updates urls before adding trailing url input", () => {
  const { controller, calls } = createController();

  controller.ensureTrailingUrlInput("entry_1");
  controller.ensureTrailingFileInput("entry_1");

  assert.deepEqual(calls, [
    ["setPendingSourceUrls", "entry_1", ["https://a.example", "https://b.example"]],
    ["ensureTrailingUrlInput", "entry_1"],
    ["ensureTrailingFileInput", "entry_1"]
  ]);
});
