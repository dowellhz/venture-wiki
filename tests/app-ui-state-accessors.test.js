const assert = require("node:assert/strict");
const test = require("node:test");

const { UI_STATE_ACCESSOR_KEYS, installUiStateAccessors } = require("../frontend/app-ui-state-accessors.js");

test("app ui state accessors proxy reads and writes through the view model", () => {
  let ui = {
    currentView: "wiki",
    selectedEntryId: "",
    activeType: "公司"
  };
  const patches = [];
  const viewModel = {
    getUiState: () => ui,
    patchUi: (patch) => {
      patches.push(patch);
      ui = { ...ui, ...patch };
    }
  };
  const target = {};

  installUiStateAccessors(viewModel, target);

  assert.equal(target.currentView, "wiki");
  target.currentView = "admin";
  target.selectedEntryId = "entry_1";

  assert.equal(target.currentView, "admin");
  assert.equal(target.selectedEntryId, "entry_1");
  assert.deepEqual(patches, [
    { currentView: "admin" },
    { selectedEntryId: "entry_1" }
  ]);
});

test("app ui state accessors are configurable for app reinitialization", () => {
  const target = {};
  const firstViewModel = {
    getUiState: () => ({ currentView: "wiki" }),
    patchUi: () => {}
  };
  const secondViewModel = {
    getUiState: () => ({ currentView: "status" }),
    patchUi: () => {}
  };

  installUiStateAccessors(firstViewModel, target);
  const descriptor = Object.getOwnPropertyDescriptor(target, "currentView");
  assert.equal(descriptor.configurable, true);
  assert.ok(UI_STATE_ACCESSOR_KEYS.includes("currentView"));

  installUiStateAccessors(secondViewModel, target);
  assert.equal(target.currentView, "status");
});
