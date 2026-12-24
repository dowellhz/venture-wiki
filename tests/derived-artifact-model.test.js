"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createDerivedArtifactDescriptor,
  isDerivedArtifactCurrent,
  planDerivedArtifactSet
} = require("../shared/derived-artifact-model.js");

test("derived artifact descriptor is stable across dependency key order", () => {
  const first = createDerivedArtifactDescriptor({
    artifactType: "vector-chunk",
    transformKey: "embedding",
    sourceRevision: "source-1",
    dependencies: { model: "m1", chunking: { size: 100, overlap: 10 } }
  });
  const second = createDerivedArtifactDescriptor({
    artifactType: "vector-chunk",
    transformKey: "embedding",
    sourceRevision: "source-1",
    dependencies: { chunking: { overlap: 10, size: 100 }, model: "m1" }
  });

  assert.equal(first.revision, second.revision);
  assert.equal(isDerivedArtifactCurrent({ derivation: first }, second), true);
});

test("derived artifact descriptor changes with source, transform or dependency versions", () => {
  const base = {
    artifactType: "entry-search-document",
    transformKey: "structured-search-document",
    transformVersion: 1,
    sourceRevision: "entry-v1",
    dependencies: { model: "embedding-v1" }
  };
  const revision = createDerivedArtifactDescriptor(base).revision;

  assert.notEqual(createDerivedArtifactDescriptor({ ...base, sourceRevision: "entry-v2" }).revision, revision);
  assert.notEqual(createDerivedArtifactDescriptor({ ...base, transformVersion: 2 }).revision, revision);
  assert.notEqual(createDerivedArtifactDescriptor({ ...base, dependencies: { model: "embedding-v2" } }).revision, revision);
});

test("derived artifact planner identifies inserts, updates, unchanged items and deletions", () => {
  const descriptor = (revision) => ({ revision });
  const plan = planDerivedArtifactSet({
    desired: [
      { id: "new", derivation: descriptor("1") },
      { id: "changed", derivation: descriptor("2") },
      { id: "same", derivation: descriptor("3") }
    ],
    current: [
      { id: "changed", derivation: descriptor("1") },
      { id: "same", derivation: descriptor("3") },
      { id: "stale", derivation: descriptor("4") }
    ],
    keyOf: (item) => item.id,
    descriptorOf: (item) => item.derivation
  });

  assert.deepEqual(plan.inserted.map((item) => item.id), ["new"]);
  assert.deepEqual(plan.updated.map((item) => item.id), ["changed"]);
  assert.deepEqual(plan.unchanged.map((item) => item.id), ["same"]);
  assert.deepEqual(plan.deleted.map((item) => item.id), ["stale"]);
});
