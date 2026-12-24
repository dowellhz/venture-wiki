"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  __private: { categoryLabelX }
} = require("../report/entry-pdf-growth-chart-renderer.js");

test("PDF chart labels use slot centers for bars and endpoint positions for lines", () => {
  const geometry = { x: 42, width: 400, categoryCount: 2 };

  assert.deepEqual(
    [0, 1].map((index) => categoryLabelX("bar", index, geometry)),
    [142, 342]
  );
  assert.deepEqual(
    [0, 1].map((index) => categoryLabelX("line", index, geometry)),
    [42, 442]
  );
});
