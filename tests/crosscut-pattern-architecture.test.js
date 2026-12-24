"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { analyzeCrosscutPatterns, classify } = require("../scripts/crosscut-pattern-analysis.js");

const baseline = JSON.parse(fs.readFileSync(path.resolve(__dirname, "crosscut-patterns.baseline.json"), "utf8"));

test("crosscut baseline classifies each pattern with owner and exit condition", () => {
  assert.equal(baseline.schemaVersion, 1);
  for (const item of baseline.categories) {
    assert.ok(item.pattern);
    assert.ok(item.category);
    assert.ok(Number.isInteger(item.files));
    assert.ok(item.owner);
    assert.ok(item.exitCondition);
  }
});

test("crosscut guard rejects growth and requires baseline shrink", () => {
  const fixture = {
    schemaVersion: 1,
    categories: [{ pattern: "result", category: "legacy-domain-failure", files: 1, owner: "Architecture", exitCondition: "migrate" }]
  };
  const growth = analyzeCrosscutPatterns({
    sources: { "company/a.js": "return { ok: false };", "company/b.js": "return { ok: false };" },
    baseline: fixture
  });
  assert.match(growth.failures.join("\n"), /baseline grew/);
  const shrink = analyzeCrosscutPatterns({ sources: {}, baseline: fixture });
  assert.match(shrink.failures.join("\n"), /baseline shrank/);
});

test("crosscut classifier preserves protocol, durable attempt and algorithm semantics", () => {
  assert.equal(classify("result", "routes/items.js", "return { ok: false }"), "protocol-dto");
  assert.equal(classify("retry", "storage/jobs/runner.js", "for (let attempt=0; attempt<2; attempt++)"), "durable-attempt");
  assert.equal(classify("retry", "meeting-sum/meeting-sum-quality-repair-runner.js", "for (let attempt=1; attempt<2; attempt++)"), "bounded-repair-loop");
  assert.equal(classify("map", "company/scoring.js", "new Map()"), "algorithm-index");
  assert.equal(classify("map", "crawler/result-cache.js", "new Map()"), "lifecycle-cache");
  assert.equal(classify("map", "core/capability-registry.js", "new Map()"), "capability-registry");
  assert.equal(classify("map", "browser-search/inflight-search-registry.js", "new Map()"), "inflight-registry");
});
