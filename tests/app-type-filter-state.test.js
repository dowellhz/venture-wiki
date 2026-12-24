const assert = require("node:assert/strict");
const test = require("node:test");
const typeFilterState = require("../frontend/app-type-filter-state.js");

test("type filter state keeps core filters and hides empty optional filters", () => {
  const filters = typeFilterState.getTypeFilters({
    current: {
      entries: [
        { type: "行业" },
        { type: "速递" }
      ]
    },
    templates: { 公司: {}, 行业: {}, 速递: {}, 人物: {}, 政策法规: {}, 内部项目: {} },
    active: "行业"
  });

  assert.deepEqual(filters, [
    { type: "公司", count: 0, active: false },
    { type: "人物", count: 0, active: false },
    { type: "行业", count: 1, active: true },
    { type: "速递", count: 1, active: false }
  ]);
});

test("type filter state prefers backend type counts", () => {
  const filters = typeFilterState.getTypeFilters({
    current: {
      counts: { byType: { 公司: 7, 行业: 2 } },
      entries: [{ type: "公司" }]
    },
    templates: { 公司: {}, 行业: {} },
    active: "公司"
  });

  assert.deepEqual(filters.slice(0, 3), [
    { type: "公司", count: 7, active: true },
    { type: "人物", count: 0, active: false },
    { type: "行业", count: 2, active: false }
  ]);
});
