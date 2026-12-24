const test = require("node:test");
const assert = require("node:assert/strict");
const { areJsonValuesEqual } = require("../shared/json-value-equality.js");

test("json value equality ignores object key order recursively", () => {
  const left = [{ status: "weak", sources: [{ url: "", sourceId: "source_1" }] }];
  const right = [{ sources: [{ sourceId: "source_1", url: "" }], status: "weak" }];

  assert.equal(areJsonValuesEqual(left, right), true);
});

test("json value equality preserves array order and values", () => {
  assert.equal(areJsonValuesEqual(["a", "b"], ["b", "a"]), false);
  assert.equal(areJsonValuesEqual({ count: 1 }, { count: 2 }), false);
});
