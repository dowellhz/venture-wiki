"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { create } = require("../frontend/entry-version-panel-view.js");

test("entry version panel renders maintenance evidence with fields and sources", () => {
  const view = create({
    escapeHtml: (value) => String(value || ""),
    formatDisplayTimestamp: (value) => String(value || ""),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => String(value || ""),
    formatEntrySection: (_title, value) => String(value || ""),
    isCurrentUserAdmin: () => false,
    isUsCompanyEntryId: () => false
  });
  const html = view.renderEntryVersionPanel({ id: "entry_1" }, {
    entryId: "entry_1",
    open: true,
    pending: false,
    versions: [],
    maintenanceEvents: [{
      type: "citation_repaired",
      status: "succeeded",
      summary: "自动重建引用",
      actor: "wiki.lint",
      at: "2026-08-01T00:00:00.000Z",
      fields: ["citations"],
      sourceIds: ["source_1"]
    }]
  });

  assert.match(html, /维护证据/);
  assert.match(html, /引用修复/);
  assert.match(html, /自动重建引用/);
  assert.match(html, /字段：citations/);
  assert.match(html, /来源：source_1/);
});
