"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  analyzeDomainBoundaries,
  formatDomainBoundarySummary,
  validateDomainBoundaryManifest
} = require("../scripts/domain-boundary-analysis.js");

const ROOT = path.resolve(__dirname, "..");
const manifest = readJson("docs/architecture/domain-boundaries.json");
const baseline = readJson("tests/domain-boundary-imports.baseline.json");

test("domain boundary manifest defines ten logical domains and the audited physical roots", () => {
  assert.deepEqual(validateDomainBoundaryManifest(manifest), []);
  assert.equal(Object.keys(manifest.logicalDomains).length, 10);
  for (const root of manifest.dependencyAudit.roots) {
    assert.ok(
      manifest.physicalDomains[root] || manifest.dependencyAudit.sharedKernelRoots.includes(root),
      `${root} requires an owner`
    );
  }
});

test("declared public entrypoints exist and stay inside their physical domain", () => {
  for (const [root, definition] of Object.entries(manifest.physicalDomains)) {
    for (const entrypoint of definition.publicEntrypoints) {
      assert.equal(entrypoint.startsWith("../"), false, `${root}/${entrypoint}`);
      assert.ok(fs.existsSync(path.join(ROOT, root, entrypoint)), `${root}/${entrypoint} does not exist`);
    }
  }
});

test("current internal import baseline only shrinks from the audited edge count and retains exit metadata", () => {
  assert.equal(baseline.schemaVersion, 1);
  assert.equal(baseline.initialInternalEdgeCount, 373);
  assert.ok(baseline.edges.length < baseline.initialInternalEdgeCount);
  assert.equal(new Set(baseline.edges).size, baseline.edges.length);
  assert.equal(baseline.owner, "Architecture");
  assert.ok(baseline.reason);
  assert.equal(baseline.createdAt, "2026-10-07");
  assert.equal(baseline.reviewBy, "2027-03-31");
  assert.ok(baseline.defaultExitCondition);
  assert.ok(baseline.defaultExitBatch);
});

test("internal import baseline review expires closed", () => {
  const fixtureManifest = createFixtureManifest();
  const edge = "alpha/service.js -> beta/internal.js";
  const report = analyzeDomainBoundaries({
    dependencyObject: {
      "alpha/service.js": ["beta/internal.js"],
      "beta/internal.js": []
    },
    manifest: fixtureManifest,
    baseline: {
      edges: [edge],
      owner: "Architecture",
      reason: "migration",
      createdAt: "2026-10-01",
      reviewBy: "2026-10-07",
      defaultExitBatch: "B1",
      defaultExitCondition: "use public entry"
    },
    today: new Date("2026-10-08T00:00:00Z")
  });
  assert.match(report.failures.join("\n"), /baseline review expired/);
});

test("domain boundary guard rejects new internal imports", () => {
  const fixtureManifest = createFixtureManifest();
  const report = analyzeDomainBoundaries({
    dependencyObject: {
      "alpha/service.js": ["beta/internal.js"],
      "beta/internal.js": []
    },
    manifest: fixtureManifest,
    baseline: { edges: [] },
    today: new Date("2026-10-08T00:00:00Z")
  });
  assert.deepEqual(report.added, ["alpha/service.js -> beta/internal.js"]);
  assert.match(report.failures.join("\n"), /new cross-domain internal imports/);
});

test("domain boundary guard requires shrinking stale baseline edges", () => {
  const report = analyzeDomainBoundaries({
    dependencyObject: { "alpha/service.js": [], "beta/internal.js": [] },
    manifest: createFixtureManifest(),
    baseline: { edges: ["alpha/service.js -> beta/internal.js"] },
    today: new Date("2026-10-08T00:00:00Z")
  });
  assert.deepEqual(report.removed, ["alpha/service.js -> beta/internal.js"]);
  assert.match(report.failures.join("\n"), /shrink the baseline/);
});

test("public entry imports are reported separately from internal bypasses", () => {
  const report = analyzeDomainBoundaries({
    dependencyObject: {
      "alpha/service.js": ["beta/module.js", "beta/contracts/query.js"],
      "beta/module.js": [],
      "beta/contracts/query.js": []
    },
    manifest: createFixtureManifest(),
    baseline: { edges: [] },
    today: new Date("2026-10-08T00:00:00Z")
  });
  assert.equal(report.metrics.crossDomainEdges, 2);
  assert.equal(report.metrics.publicEntryEdges, 2);
  assert.equal(report.metrics.internalBypassEdges, 0);
  assert.deepEqual(report.failures, []);
});

test("a physical-domain contract can allow one public dependency without opening the logical layer", () => {
  const fixtureManifest = createFixtureManifest();
  fixtureManifest.logicalDomains["domain-0"].allowedDependencies = [];
  fixtureManifest.physicalDomains.alpha.allowedPublicDependencies = ["beta"];
  const report = analyzeDomainBoundaries({
    dependencyObject: {
      "alpha/service.js": ["beta/module.js"],
      "beta/module.js": []
    },
    manifest: fixtureManifest,
    baseline: { edges: [] },
    today: new Date("2026-10-08T00:00:00Z")
  });
  assert.deepEqual(report.failures, []);
  assert.equal(report.metrics.publicEntryEdges, 1);
});

test("a physical-domain public contract does not permit internal imports", () => {
  const fixtureManifest = createFixtureManifest();
  fixtureManifest.logicalDomains["domain-0"].allowedDependencies = [];
  fixtureManifest.physicalDomains.alpha.allowedPublicDependencies = ["beta"];
  const report = analyzeDomainBoundaries({
    dependencyObject: {
      "alpha/service.js": ["beta/internal.js"],
      "beta/internal.js": []
    },
    manifest: fixtureManifest,
    baseline: { edges: [] },
    today: new Date("2026-10-08T00:00:00Z")
  });
  assert.match(report.failures.join("\n"), /new cross-domain internal imports/);
});

test("expired exceptions fail closed", () => {
  const fixtureManifest = createFixtureManifest();
  fixtureManifest.temporaryExceptions.push({
    edge: "alpha/service.js -> beta/internal.js",
    owner: "Architecture",
    reason: "temporary migration",
    exitCondition: "beta exposes a public command",
    reviewBy: "2026-10-07"
  });
  const report = analyzeDomainBoundaries({
    dependencyObject: {
      "alpha/service.js": ["beta/internal.js"],
      "beta/internal.js": []
    },
    manifest: fixtureManifest,
    baseline: { edges: [] },
    today: new Date("2026-10-08T00:00:00Z")
  });
  assert.match(report.failures.join("\n"), /exceptions expired/);
});

test("domain boundary report exposes stable audit metrics", () => {
  const report = analyzeDomainBoundaries({
    dependencyObject: {
      "alpha/service.js": ["beta/module.js"],
      "beta/module.js": ["alpha/module.js"],
      "alpha/module.js": []
    },
    manifest: createFixtureManifest(),
    baseline: { edges: [] },
    today: new Date("2026-10-08T00:00:00Z")
  });
  assert.match(formatDomainBoundarySummary(report), /2 cross-domain edges/);
  assert.equal(report.metrics.bidirectionalDomainPairs, 1);
});

function createFixtureManifest() {
  const logicalDomains = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [
    `domain-${index}`,
    { allowedDependencies: index === 0 ? ["domain-1"] : index === 1 ? ["domain-0"] : [] }
  ]));
  return {
    schemaVersion: 1,
    logicalDomains,
    physicalDomains: {
      alpha: { logicalDomain: "domain-0", publicEntrypoints: ["module.js"] },
      beta: { logicalDomain: "domain-1", publicEntrypoints: ["module.js"] }
    },
    dependencyAudit: {
      roots: ["alpha", "beta"],
      sharedKernelRoots: [],
      publicContractDirectories: ["contracts"]
    },
    temporaryExceptions: []
  };
}

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), "utf8"));
}
