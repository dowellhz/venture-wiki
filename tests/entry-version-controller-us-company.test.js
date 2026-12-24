const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/entry-version-controller.js");

test("entry version controller matches US company by companyId alias", async () => {
  const requested = [];
  let renders = 0;
  const controller = create({
    apiClient: {
      async requestJson(url) {
        requested.push(url);
        return { ok: true, versions: [], total: 0, hasMore: false };
      }
    },
    escapeHtml: (value) => String(value || ""),
    formatDisplayTimestamp: (value) => String(value || ""),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => String(value || ""),
    formatEntrySection: (_title, value) => String(value || ""),
    renderEntryDetail: () => { renders += 1; },
    isCurrentUserAdmin: () => true,
    getCurrentUsername: () => "tester",
    getState: () => ({
      usCompanyEntries: [{
        id: "entry_like_omen",
        entryId: "entry_like_omen",
        companyId: "us_omen",
        type: "公司",
        title: "Omen AI",
        __usCompanyEntryLike: true
      }]
    }),
    setState: () => {},
    getSelectedEntryId: () => "",
    setSelectedEntryId: () => {}
  });

  await controller.toggleEntryVersions("us_omen");

  assert.deepEqual(requested, ["/api/us-company/versions?companyId=us_omen&limit=20&offset=0"]);
  assert.equal(renders, 2);
});

test("entry version controller uses US versions endpoint for US company ids before hydration", async () => {
  const requested = [];
  const controller = create({
    apiClient: {
      async requestJson(url) {
        requested.push(url);
        return { ok: true, versions: [], total: 0, hasMore: false };
      }
    },
    escapeHtml: (value) => String(value || ""),
    formatDisplayTimestamp: (value) => String(value || ""),
    formatRichText: (value) => String(value || ""),
    stripDisplaySourceMarkers: (value) => String(value || ""),
    formatEntrySection: (_title, value) => String(value || ""),
    renderEntryDetail: () => {},
    isCurrentUserAdmin: () => true,
    getCurrentUsername: () => "tester",
    getState: () => ({ usCompanyEntries: [] }),
    setState: () => {},
    getSelectedEntryId: () => "",
    setSelectedEntryId: () => {}
  });

  await controller.toggleEntryVersions("us_company_candidate_1782946864631_i3tcc7");

  assert.deepEqual(requested, ["/api/us-company/versions?companyId=us_company_candidate_1782946864631_i3tcc7&limit=20&offset=0"]);
});
