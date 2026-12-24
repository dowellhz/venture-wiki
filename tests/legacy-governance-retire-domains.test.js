const assert = require("node:assert/strict");
const test = require("node:test");

test("legacy governance retire domains blocks when observation gates are missing", async () => {
  const { buildRetirementPlan } = await import("../scripts/legacy-governance-retire-domains.mjs");

  const plan = buildRetirementPlan({
    readyToRetire: [],
    blocked: [{
      domain: "source-link",
      missingGates: ["observation_window_satisfied"]
    }]
  }, { requestedDomain: "all" });

  assert.equal(plan.ok, false);
  assert.ok(plan.blockers.some((item) => /no domains/.test(item)));
  assert.ok(plan.blockers.some((item) => /source-link/.test(item)));
});

test("legacy governance retire domains can plan partial ready domains", async () => {
  const { buildRetirementPlan } = await import("../scripts/legacy-governance-retire-domains.mjs");

  const plan = buildRetirementPlan({
    readyToRetire: ["source-link"],
    blocked: [{ domain: "company-profile" }]
  }, { requestedDomain: "all", allowPartial: true });

  assert.equal(plan.ok, true);
  assert.deepEqual(plan.domains, ["source-link"]);
});

test("legacy governance retire domains rewrites manifest lifecycle and apply guard", async () => {
  const { applyRetirementsToManifestText } = await import("../scripts/legacy-governance-retire-domains.mjs");
  const text = `
const LEGACY_DATA_GOVERNANCE_DOMAINS = Object.freeze({
  "source-link": Object.freeze({
    domain: "source-link",
    lifecycleStatus: LIFECYCLE_STATUSES.OBSERVING,
    allowApply: true,
    exitGates: Object.freeze([])
  }),
  "company-profile": Object.freeze({
    domain: "company-profile",
    lifecycleStatus: LIFECYCLE_STATUSES.OBSERVING,
    allowApply: true,
    exitGates: Object.freeze([])
  })
});
`;

  const next = applyRetirementsToManifestText(text, ["source-link"]);

  assert.match(next, /"source-link": Object\.freeze\(\{[\s\S]*lifecycleStatus: LIFECYCLE_STATUSES\.RETIRED,/);
  assert.match(next, /"source-link": Object\.freeze\(\{[\s\S]*allowApply: false,/);
  assert.match(next, /"company-profile": Object\.freeze\(\{[\s\S]*lifecycleStatus: LIFECYCLE_STATUSES\.OBSERVING,/);
});

test("legacy governance retire domains dry-run does not write manifest", async () => {
  const { runLegacyGovernanceRetireDomains } = await import("../scripts/legacy-governance-retire-domains.mjs");
  let wrote = false;

  const result = await runLegacyGovernanceRetireDomains({
    domain: "source-link",
    apply: false,
    report: { readyToRetire: ["source-link"], blocked: [] },
    readText: async () => "",
    writeText: async () => { wrote = true; }
  });

  assert.equal(result.ok, true);
  assert.equal(result.applied, false);
  assert.equal(wrote, false);
});
