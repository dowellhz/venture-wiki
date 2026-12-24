"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const { validateEvidenceHttpFixture } = require("../scripts/verification/manual-evidence-http-disconnect.cjs");
test("HTTP/Postgres evidence verifier accepts only its disposable source directory and fixed candidate", () => {
  const fixture = { rootDir: path.join(os.tmpdir(), "manual-evidence-fetch-test"), candidateId: "manual-evidence-late-fetch" };
  assert.doesNotThrow(() => validateEvidenceHttpFixture(fixture));
  assert.doesNotThrow(() => validateEvidenceHttpFixture({ ...fixture, candidateId: "manual-evidence-lost-fetch" }));
  assert.doesNotThrow(() => validateEvidenceHttpFixture({ ...fixture, candidateId: "manual-evidence-deleted-fetch" }));
  for (const value of [{ ...fixture, rootDir: "/home/production/data" }, { ...fixture, rootDir: path.join(fixture.rootDir, "nested") },
    { ...fixture, candidateId: "real-candidate" }, { ...fixture, rootDir: os.tmpdir() }, {}]) {
    assert.throws(() => validateEvidenceHttpFixture(value), /disposable/);
  }
});
