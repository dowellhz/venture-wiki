const assert = require("node:assert/strict");
const { readdirSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

function listProfile(profile) {
  const result = spawnSync(process.execPath, ["scripts/run-test-profile.mjs", profile, "--list"], {
    cwd: process.cwd(),
    encoding: "utf8"
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim().split(/\n/).filter(Boolean);
}

test("run-test-profile keeps split slow suites out of fast profile", () => {
  const fullFiles = listProfile("full");
  const fastFiles = listProfile("fast");

  assert.deepEqual(fullFiles, readdirSync("tests").filter(file => file.endsWith(".test.js")).map(file => `tests/${file}`).sort(),
    "list mode must flush its complete output before exiting");

  assert.ok(fullFiles.includes("tests/entry-workflow-approval.test.js"));
  assert.ok(fullFiles.includes("tests/api-directory-routes.test.js"));
  assert.ok(fullFiles.includes("tests/us-company-radar-candidates.test.js"));

  assert.equal(fastFiles.includes("tests/entry-workflow-approval.test.js"), false);
  assert.equal(fastFiles.includes("tests/api-directory-routes.test.js"), false);
  assert.equal(fastFiles.includes("tests/us-company-radar-candidates.test.js"), false);
});
