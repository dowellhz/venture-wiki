const assert = require("node:assert/strict");
const { access, mkdir, mkdtemp, stat, utimes, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

test("job result orphan cleanup previews and deletes only old unreferenced files", async () => {
  const {
    cleanupJobResultOrphans,
    readJobResultOrphanPreview
  } = await import("../scripts/wiki-job-result-orphan-cleanup.mjs");
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-job-result-orphans-"));
  await writeResultFile(dataDir, "job_old_orphan", "old orphan", "2026-07-07T00:00:00.000Z");
  await writeResultFile(dataDir, "job_old_referenced", "old referenced", "2026-07-07T00:00:00.000Z");
  await writeResultFile(dataDir, "job_fresh_orphan", "fresh orphan", "2026-07-09T00:30:00.000Z");
  const store = {
    readReferencedJobResultRefs: async () => ["objects/jobs/job_old_referenced/result.json"]
  };
  const options = {
    dataDir,
    maxAgeMs: 24 * 60 * 60 * 1000,
    nowMs: Date.parse("2026-07-09T01:00:00.000Z")
  };

  const preview = await readJobResultOrphanPreview(store, options);
  const cleanup = await cleanupJobResultOrphans(store, options);

  assert.equal(preview.files, 1);
  assert.equal(cleanup.files, 1);
  assert.deepEqual(cleanup.deletedResultRefs, ["objects/jobs/job_old_orphan/result.json"]);
  await assert.rejects(() => stat(path.join(dataDir, "objects/jobs/job_old_orphan/result.json")));
  await access(path.join(dataDir, "objects/jobs/job_old_referenced/result.json"));
  await access(path.join(dataDir, "objects/jobs/job_fresh_orphan/result.json"));
});

async function writeResultFile(dataDir, jobId, content, mtimeIso) {
  const filePath = path.join(dataDir, "objects", "jobs", jobId, "result.json");
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify({ content }), "utf8");
  const mtime = new Date(mtimeIso);
  await utimes(filePath, mtime, mtime);
}
