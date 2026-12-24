"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createMonthlyFinancingReportSteps
} = require("../financing-trends/monthly-financing-report-step-list.js");

test("monthly financing step list wires artifacts in definition order", async () => {
  const calls = [];
  const handlers = Object.fromEntries([
    "collect", "classify", "digest", "themes", "industry-snapshot", "company-context", "charts",
    "research", "audit", "evidence", "render", "persist", "publish"
  ].map((name) => [name, async (...inputs) => {
    calls.push({ name, inputs });
    return { name };
  }]));
  const steps = createMonthlyFinancingReportSteps(handlers);
  const artifacts = {};
  for (const step of steps) artifacts[step.name] = await step.run({ artifacts });

  assert.deepEqual(steps.map((step) => step.name), [
    "collect", "classify", "digest", "themes", "industry-snapshot", "company-context", "charts",
    "research", "audit", "evidence", "render", "persist", "publish"
  ]);
  assert.deepEqual(calls.find((call) => call.name === "evidence").inputs.map((item) => item.name), ["charts", "audit"]);
  assert.deepEqual(calls.find((call) => call.name === "publish").inputs.map((item) => item.name), ["charts", "render"]);
});
