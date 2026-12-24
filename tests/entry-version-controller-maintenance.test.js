"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { create } = require("../frontend/entry-version-controller.js");

test("entry version controller loads versions and maintenance evidence together", async () => {
  const requested = [];
  const controller = create({
    apiClient: {
      async requestJson(url) {
        requested.push(url);
        if (url.startsWith("/api/maintenance/evidence")) {
          return { ok: true, events: [{ id: "event_1", type: "entry_created" }] };
        }
        return { ok: true, versions: [{ id: "v1", versionNo: 1 }], total: 1, hasMore: false };
      }
    },
    escapeHtml: (value) => String(value || ""),
    formatDisplayTimestamp: (value) => String(value || ""),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => String(value || ""),
    formatEntrySection: (_title, value) => String(value || ""),
    renderEntryDetail: () => {},
    isCurrentUserAdmin: () => false,
    getCurrentUsername: () => "tester",
    getState: () => ({ entries: [{ id: "entry_1" }] }),
    setState: () => {},
    getSelectedEntryId: () => "entry_1",
    setSelectedEntryId: () => {}
  });

  await controller.toggleEntryVersions("entry_1");
  const html = controller.renderEntryVersionPanel({ id: "entry_1" });

  assert.equal(requested.length, 2);
  assert.equal(requested.some((url) => url.includes("/api/maintenance/evidence?entryId=entry_1")), true);
  assert.match(html, /维护证据/);
  assert.match(html, /条目创建/);
});
