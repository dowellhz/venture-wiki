const assert = require("node:assert/strict");
const test = require("node:test");
const {
  STATUS,
  createDirectoryPageState,
  createDirectoryRouteKey,
  isReadyDirectoryPageState
} = require("../frontend/directory-page-state.js");

test("directory page state normalizes ready, empty and error states", () => {
  assert.equal(createDirectoryPageState({ page: { total: 2, pageEntries: [{}] } }).status, STATUS.READY);
  assert.equal(createDirectoryPageState({ page: { total: 0, pageEntries: [] } }).status, STATUS.EMPTY);
  assert.equal(createDirectoryPageState({ error: new Error("boom") }).status, STATUS.ERROR);
  assert.equal(isReadyDirectoryPageState(createDirectoryPageState({ page: { total: 0, pageEntries: [] } })), true);
});

test("directory route key is stable across route objects", () => {
  assert.equal(
    createDirectoryRouteKey({ type: "公司", layout: "list", page: "2", pageSize: "10" }),
    createDirectoryRouteKey({ type: "公司", layout: "list", page: 2, pageSize: 10 })
  );
  assert.notEqual(
    createDirectoryRouteKey({ type: "公司", layout: "list", page: 1, stageFilters: ["A轮"] }),
    createDirectoryRouteKey({ type: "公司", layout: "list", page: 1, stageFilters: ["B轮"] })
  );
  assert.notEqual(
    createDirectoryRouteKey({ type: "行业", page: 1, contentType: "paper_analysis" }),
    createDirectoryRouteKey({ type: "行业", page: 1, contentType: "research_report" })
  );
  assert.notEqual(
    createDirectoryRouteKey({ type: "行业", page: 1, graphNodeType: "topic", graphKey: "模型" }),
    createDirectoryRouteKey({ type: "行业", page: 1, graphNodeType: "technology", graphKey: "模型" })
  );
});
