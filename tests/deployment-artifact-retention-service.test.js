"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createDeploymentArtifactRetentionService,
  planDeploymentArtifactRetention,
  validateDeletionLimits
} = require("../ops/deployment-artifact-retention-service.js");
const {
  createFilesystemDeploymentArtifactRepository,
  readDependencyName
} = require("../ops/filesystem-deployment-artifact-repository.js");

function artifact(kind, name, modifiedAt, dependencyName = "") {
  return { kind, name, modifiedAt, dependencyName, totalBytes: 10, path: `/srv/wiki/${kind}s/${name}` };
}

test("deployment artifact plan protects current, previous, newest releases and their dependencies", () => {
  const artifacts = [
    artifact("release", "r4", 4, "d4"),
    artifact("release", "r3", 3, "d3"),
    artifact("release", "r2", 2, "d2"),
    artifact("release", "r1", 1, "d1"),
    artifact("dependency", "d4", 4),
    artifact("dependency", "d3", 3),
    artifact("dependency", "d2", 2),
    artifact("dependency", "d1", 1)
  ];
  const plan = planDeploymentArtifactRetention(artifacts, {
    currentRelease: "releases/r4",
    previousRelease: "releases/r2",
    keepLatestReleases: 2
  });

  assert.deepEqual(plan.protectedReleaseNames.sort(), ["r2", "r3", "r4"]);
  assert.deepEqual(plan.protectedDependencyNames.sort(), ["d2", "d3", "d4"]);
  assert.deepEqual(plan.deleteCandidates.map((item) => `${item.kind}:${item.name}`), ["release:r1", "dependency:d1"]);
});

test("deployment artifact plan protects a release still used by a live service", () => {
  const artifacts = [
    artifact("release", "r4", 4, "d4"),
    artifact("release", "r3", 3, "d3"),
    artifact("release", "r2", 2, "d2"),
    artifact("release", "r1", 1, "d1"),
    artifact("dependency", "d4", 4),
    artifact("dependency", "d3", 3),
    artifact("dependency", "d2", 2),
    artifact("dependency", "d1", 1)
  ];
  const plan = planDeploymentArtifactRetention(artifacts, {
    currentRelease: "releases/r4",
    protectedReleases: ["releases/r1"],
    keepLatestReleases: 2
  });

  assert.deepEqual(plan.protectedReleaseNames.sort(), ["r1", "r3", "r4"]);
  assert.deepEqual(plan.protectedDependencyNames.sort(), ["d1", "d3", "d4"]);
  assert.deepEqual(plan.deleteCandidates.map((item) => `${item.kind}:${item.name}`), ["release:r2", "dependency:d2"]);
});

test("deployment artifact retention previews by default and applies only within limits", async () => {
  const removed = [];
  const service = createDeploymentArtifactRetentionService({
    repository: {
      listArtifacts: async () => [artifact("release", "old", 1), artifact("release", "new", 2)],
      removeArtifact: async (item) => removed.push(item.name)
    },
    lock: { tryAcquire: async () => ({ acquired: true, token: "x" }), release: async () => true },
    audit: { record: async () => {} }
  });
  const preview = await service.run({
    apply: false,
    policy: { currentRelease: "new", keepLatestReleases: 2 },
    limits: { maxDeleteGroups: 10, maxDeleteBytes: 100 }
  });
  assert.equal(preview.ok, true);
  assert.deepEqual(removed, []);

  const blocked = validateDeletionLimits([artifact("release", "old", 1)], { maxDeleteGroups: 0, maxDeleteBytes: 100 });
  assert.match(blocked, /exceed limit 0/);
});

test("deployment artifact repository removes only an exact version directory", async () => {
  const removals = [];
  const repository = createFilesystemDeploymentArtifactRepository({
    projectDir: "/srv/wiki",
    fsApi: { rm: async (...args) => removals.push(args) }
  });

  await repository.removeArtifact({
    kind: "release",
    name: "release-1",
    path: "/srv/wiki/releases/release-1"
  });
  await assert.rejects(
    () => repository.removeArtifact({ kind: "release", name: "../data", path: "/srv/wiki/data" }),
    /unsafe deployment artifact target/
  );
  assert.deepEqual(removals, [["/srv/wiki/releases/release-1", { recursive: true, force: false }]]);
});

test("deployment artifact repository resolves only dependency links inside the dependency root", async () => {
  const inside = await readDependencyName(
    { readlink: async () => "../../dependencies/deps-1/node_modules" },
    "/srv/wiki/releases/release-1",
    "/srv/wiki/dependencies"
  );
  const outside = await readDependencyName(
    { readlink: async () => "../../data/node_modules" },
    "/srv/wiki/releases/release-1",
    "/srv/wiki/dependencies"
  );
  assert.equal(inside, "deps-1");
  assert.equal(outside, "");
});
