"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const releaseRuntime = path.join(__dirname, "..", "scripts", "deployment-release-runtime.sh");

test("release runtime atomically activates a staged release", (context) => {
  const fixture = createReleaseFixture(context);
  const result = runReleaseRuntime(fixture, `
activate_remote_release
[ "$(readlink "$REMOTE_CURRENT_LINK")" = "$REMOTE_RELEASE_TARGET" ]
mark_remote_release_committed
rollback_remote_release
`);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readlinkSync(fixture.currentLink), fixture.newTarget);
  assert.equal(fs.readFileSync(path.join(fixture.lockDir, "previous-release"), "utf8").trim(), fixture.oldTarget);
});

test("release runtime restores the previous release after a post-activation failure", (context) => {
  const fixture = createReleaseFixture(context);
  const result = runReleaseRuntime(fixture, `
trap rollback_remote_release EXIT
activate_remote_release
[ "$(readlink "$REMOTE_CURRENT_LINK")" = "$REMOTE_RELEASE_TARGET" ]
exit 23
`);

  assert.equal(result.status, 23, result.stderr);
  assert.equal(fs.readlinkSync(fixture.currentLink), fixture.oldTarget);
});

function createReleaseFixture(context) {
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "enterprise-wiki-release-runtime-"));
  context.after(() => fs.rmSync(projectDir, { recursive: true, force: true }));
  const oldTarget = "releases/old-release";
  const newTarget = "releases/new-release";
  const currentLink = path.join(projectDir, "current");
  const lockDir = path.join(projectDir, "data", "deploy-operation.lock");
  const fakeBin = path.join(projectDir, "fake-bin");
  fs.mkdirSync(path.join(projectDir, oldTarget), { recursive: true });
  fs.mkdirSync(path.join(projectDir, newTarget), { recursive: true });
  fs.mkdirSync(lockDir, { recursive: true });
  fs.mkdirSync(fakeBin, { recursive: true });
  fs.symlinkSync(oldTarget, currentLink);
  for (const command of ["sudo", "systemctl"]) {
    const executable = path.join(fakeBin, command);
    fs.writeFileSync(executable, "#!/usr/bin/env bash\nexit 0\n", "utf8");
    fs.chmodSync(executable, 0o755);
  }
  const moveExecutable = path.join(fakeBin, "mv");
  fs.writeFileSync(moveExecutable, [
    "#!/usr/bin/env node",
    "const fs = require('node:fs');",
    "const values = process.argv.slice(-2);",
    "fs.renameSync(values[0], values[1]);",
    ""
  ].join("\n"), "utf8");
  fs.chmodSync(moveExecutable, 0o755);
  return { projectDir, oldTarget, newTarget, currentLink, lockDir, fakeBin };
}

function runReleaseRuntime(fixture, body) {
  const script = `
set -euo pipefail
remote_bash() { bash -s; }
source "$RELEASE_RUNTIME"
export REMOTE_DIR="$PROJECT_DIR"
export REMOTE_RELEASE_TARGET="$NEW_TARGET"
export REMOTE_CURRENT_LINK="$CURRENT_LINK"
export DEPLOY_LOCK_DIR="$LOCK_DIR"
export DEPLOY_LOCK_TOKEN="test-token"
export SERVICE_NAME="enterprise-wiki.service"
DEPLOY_RELEASE_ACTIVATED=0
DEPLOY_RELEASE_COMMITTED=0
${body}
`;
  return spawnSync("bash", ["-c", script], {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${fixture.fakeBin}:${process.env.PATH}`,
      RELEASE_RUNTIME: releaseRuntime,
      PROJECT_DIR: fixture.projectDir,
      NEW_TARGET: fixture.newTarget,
      CURRENT_LINK: fixture.currentLink,
      LOCK_DIR: fixture.lockDir
    }
  });
}
