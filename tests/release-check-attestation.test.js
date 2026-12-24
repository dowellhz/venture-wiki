"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("release check attestation validates the same clean Git tree", async () => {
  const { buildReleaseAttestation, validateReleaseAttestation } = await import("../scripts/release-check-attestation.mjs");
  const checkedAt = new Date("2026-07-14T00:00:00.000Z");
  const current = {
    tree: "tree-a",
    dirty: false,
    nodeVersion: "v24.1.0",
    nowMs: checkedAt.getTime() + 60_000
  };
  const attestation = buildReleaseAttestation(current, "ci", checkedAt);

  assert.equal(validateReleaseAttestation(attestation, current, { maxAgeMs: 3_600_000 }).ok, true);
});

test("release check attestation rejects changed, dirty, stale, or different-runtime trees", async () => {
  const { buildReleaseAttestation, validateReleaseAttestation } = await import("../scripts/release-check-attestation.mjs");
  const checkedAt = new Date("2026-07-14T00:00:00.000Z");
  const base = { tree: "tree-a", dirty: false, nodeVersion: "v24.1.0", nowMs: checkedAt.getTime() };
  const attestation = buildReleaseAttestation(base, "release", checkedAt);
  const validate = (patch) => validateReleaseAttestation(attestation, { ...base, ...patch }, { maxAgeMs: 3_600_000 });

  assert.equal(validate({ tree: "tree-b" }).ok, false);
  assert.equal(validate({ dirty: true }).ok, false);
  assert.equal(validate({ nodeVersion: "v22.1.0" }).ok, false);
  assert.equal(validate({ nowMs: checkedAt.getTime() + 3_600_001 }).ok, false);
});

test("release check attestation only accepts full release profiles", async () => {
  const { buildReleaseAttestation } = await import("../scripts/release-check-attestation.mjs");
  assert.throws(() => buildReleaseAttestation({ tree: "tree-a", nodeVersion: "v24" }, "targeted"), /unsupported/);
});

test("release check attestation uses a tree-keyed shared Git directory path", async () => {
  const { buildAttestationPath } = await import("../scripts/release-check-attestation.mjs");
  const tree = "a".repeat(40);

  assert.equal(
    buildAttestationPath({ cwd: "/repo/worktree", commonDir: "/repo/.git", tree }),
    `/repo/.git/release-check-attestations/${tree}.json`
  );
  assert.throws(
    () => buildAttestationPath({ cwd: "/repo", commonDir: ".git", tree: "short" }),
    /40-character/
  );
});
