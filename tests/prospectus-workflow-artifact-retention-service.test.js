"use strict";

const assert = require("node:assert/strict");
const { access, mkdir, mkdtemp, utimes, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  createProspectusWorkflowArtifactRetentionService,
  safeArtifactPath,
  takeWithinLimits
} = require("../industry-prospectus/prospectus-workflow-artifact-retention-service.js");

test("prospectus artifact retention deletes only old unreferenced content-addressed files", async () => {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "prospectus-artifact-retention-"));
  const taskDir = path.join(rootDir, "prospectus_1");
  await mkdir(taskDir, { recursive: true });
  const referenced = path.join(taskDir, artifactName("parse", "a"));
  const orphan = path.join(taskDir, artifactName("analysis", "b"));
  const recent = path.join(taskDir, artifactName("quality", "c"));
  const unrelated = path.join(taskDir, "notes.json");
  await Promise.all([
    writeFile(referenced, "referenced"),
    writeFile(orphan, "orphan"),
    writeFile(recent, "recent"),
    writeFile(unrelated, "unrelated")
  ]);
  const nowMs = Date.parse("2026-10-05T00:00:00.000Z");
  const oldDate = new Date(nowMs - 40 * 24 * 60 * 60 * 1000);
  const recentDate = new Date(nowMs - 2 * 24 * 60 * 60 * 1000);
  await Promise.all([
    utimes(referenced, oldDate, oldDate),
    utimes(orphan, oldDate, oldDate),
    utimes(recent, recentDate, recentDate),
    utimes(unrelated, oldDate, oldDate)
  ]);
  const service = createProspectusWorkflowArtifactRetentionService({
    rootDir,
    readReferencedPaths: async () => [referenced, path.join(os.tmpdir(), "outside.json")]
  });

  const preview = await service.preview({
    maxAgeMs: 30 * 24 * 60 * 60 * 1000,
    maxFiles: 10,
    maxBytes: 1024,
    nowMs
  });
  assert.deepEqual(preview, {
    scannedFiles: 3,
    referencedFiles: 1,
    eligibleFiles: 1,
    eligibleBytes: 6,
    selectedFiles: 1,
    selectedBytes: 6,
    capped: false
  });

  const cleanup = await service.cleanup({
    maxAgeMs: 30 * 24 * 60 * 60 * 1000,
    maxFiles: 10,
    maxBytes: 1024,
    nowMs
  });
  assert.equal(cleanup.deletedFiles, 1);
  assert.deepEqual(cleanup.deletedPaths, [orphan]);
  await assert.rejects(access(orphan), /ENOENT/);
  await Promise.all([access(referenced), access(recent), access(unrelated)]);
});

test("prospectus artifact retention keeps deletion batches within file and byte budgets", () => {
  const candidates = [
    { path: "/a", bytes: 4 },
    { path: "/b", bytes: 5 },
    { path: "/c", bytes: 1 }
  ];
  assert.deepEqual(takeWithinLimits(candidates, { maxFiles: 2, maxBytes: 9 }), candidates.slice(0, 2));
  assert.deepEqual(takeWithinLimits(candidates, { maxFiles: 3, maxBytes: 8 }), candidates.slice(0, 1));
  assert.equal(safeArtifactPath("/safe/root", "/safe/root/task/value.json"), "/safe/root/task/value.json");
  assert.equal(safeArtifactPath("/safe/root", "/safe/root-other/value.json"), "");
  assert.throws(() => createProspectusWorkflowArtifactRetentionService(), /rootDir is required/);
});

function artifactName(stage, character) {
  return `${stage}-${character.repeat(64)}.json`;
}
