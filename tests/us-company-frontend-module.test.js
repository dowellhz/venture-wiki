const assert = require("node:assert/strict");
const test = require("node:test");

require("../frontend/us-company/radar-view-model.js");
require("../frontend/us-company/radar-action-controller.js");
const { create } = require("../frontend/us-company/module.js");

test("US frontend module owns view model and exposes directory actions", () => {
  let rendered = 0;
  const module = create({
    $: () => null,
    apiBase: "",
    apiClient: null,
    getState: () => ({ usCompanyRadar: { candidates: [] } }),
    renderUsCompanyDirectory: () => { rendered += 1; },
    renderUsCompanyRadar: () => {},
    getCurrentView: () => "us"
  });

  assert.equal(typeof module.renderDirectoryView, "function");
  assert.equal(typeof module.openCompanyDetail, "function");
  module.setDirectorySearch("Acme");
  assert.equal(rendered, 1);
});
