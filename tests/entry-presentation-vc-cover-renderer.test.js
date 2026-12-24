"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  coverDisplayTitle,
  resolveCoverCadence,
  resolveCoverDate
} = require("../report/pptx/entry-presentation-vc-cover-renderer.js");

test("VC cover renderer derives cadence and display metadata", () => {
  assert.equal(resolveCoverCadence("AI 行业投融资周报"), "WEEKLY");
  assert.equal(resolveCoverCadence("AI 行业投融资月度趋势观察"), "MONTHLY");
  assert.equal(coverDisplayTitle("医疗行业投融资月度趋势观察（2026-07-02 至 2026-08-01）"), "医疗行业投融资月报");
  assert.equal(coverDisplayTitle("AI 行业投融资月度趋势观察（2026-07-02 至 2026-08-01）"), "AI 行业投融资月报");
  assert.equal(
    resolveCoverDate({ title: "医疗月报 2026-07-02 至 2026-08-01" }),
    "2026-07-02 — 2026-08-01"
  );
});
