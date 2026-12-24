"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("Open Deep Research systemd unit is repo-managed and resource bounded", async () => {
  const {
    buildOpenDeepResearchSystemdUnit,
    parseArgs
  } = await import("../scripts/open-deep-research-systemd.mjs");
  const options = parseArgs([
    "--project-dir", "/srv/enterprise-wiki",
    "--user", "wiki",
    "--restart-if-active"
  ], {});
  const unit = buildOpenDeepResearchSystemdUnit(options);

  assert.equal(options.start, false);
  assert.equal(options.restartIfActive, true);
  assert.equal(unit.serviceName, "open-deep-research.service");
  assert.match(unit.service, /WorkingDirectory=\/srv\/enterprise-wiki/);
  assert.match(unit.service, /ExecStart=\/usr\/bin\/env bash \/srv\/enterprise-wiki\/scripts\/start-open-deep-research\.sh/);
  assert.match(unit.service, /MemoryHigh=2800M/);
  assert.match(unit.service, /MemoryMax=3000M/);
  assert.match(unit.service, /MemorySwapMax=512M/);
  assert.match(unit.service, /OOMPolicy=stop/);
  assert.match(unit.managedOverride, /MemoryMax=3000M/);
});

test("Open Deep Research startup preserves checkpoints unless reset is explicit", () => {
  const script = fs.readFileSync(
    path.join(__dirname, "..", "scripts", "start-open-deep-research.sh"),
    "utf8"
  );

  assert.match(script, /OPEN_DEEP_RESEARCH_RESET_STATE_ON_START:-0/);
  assert.match(script, /OPEN_DEEP_RESEARCH_UV_BIN/);
  assert.match(script, /BG_JOB_ISOLATED_LOOPS="\$\{OPEN_DEEP_RESEARCH_BG_JOB_ISOLATED_LOOPS:-true\}"/);
  assert.match(script, /\$\{HOME:-\}\/\.local\/bin\/uv/);
  assert.match(script, /exec "\$UV_BIN" run --locked --python 3\.11/);
  assert.match(script, /validate_runtime/);
  assert.match(script, /langgraph_api\/utils\/stream_codec\.py/);
  assert.match(script, /incomplete distribution/);
  assert.match(script, /"\$UV_BIN" pip check/);
  assert.match(script, /OPEN_DEEP_RESEARCH_BROKEN_VENV_DIR/);
  assert.match(script, /mv \.venv "\$BROKEN_VENV_TARGET"/);
  assert.match(script, /Rebuilding Open Deep Research environment from uv\.lock/);
  assert.doesNotMatch(script, /uvx|--with-editable/);
  assert.match(script, /mv \.langgraph_api "\$STALE_STATE_TARGET"/);
  assert.match(script, /enterprise-wiki-open-deep-research-stale/);
  assert.doesNotMatch(script, /rm -rf/);
});

test("Open Deep Research startup quarantines and rebuilds an invalid environment", (context) => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "enterprise-wiki-odr-start-"));
  context.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
  const scriptsDir = path.join(fixture, "scripts");
  const odrDir = path.join(fixture, "vendor", "open_deep_research");
  const brokenRoot = path.join(fixture, "broken");
  const fakeUv = path.join(fixture, "uv");
  fs.mkdirSync(scriptsDir, { recursive: true });
  fs.mkdirSync(path.join(odrDir, ".venv"), { recursive: true });
  fs.writeFileSync(path.join(odrDir, "langgraph.json"), "{}\n", "utf8");
  fs.copyFileSync(
    path.join(__dirname, "..", "scripts", "start-open-deep-research.sh"),
    path.join(scriptsDir, "start-open-deep-research.sh")
  );
  fs.writeFileSync(fakeUv, [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "if [ \"${1:-}\" = \"run\" ] && [ \"${4:-}\" = \"3.11\" ] && [ \"${5:-}\" = \"python\" ]; then",
    "  if [ -d .venv ] && [ ! -f .venv/rebuilt ]; then exit 23; fi",
    "  mkdir -p .venv",
    "  touch .venv/rebuilt",
    "  exit 0",
    "fi",
    "if [ \"${1:-}\" = \"pip\" ] && [ \"${2:-}\" = \"check\" ]; then exit 0; fi",
    "printf '%s\\n' \"$*\" > \"$ODR_TEST_EXEC_LOG\"",
    ""
  ].join("\n"), "utf8");
  fs.chmodSync(fakeUv, 0o755);

  const result = spawnSync("bash", [path.join(scriptsDir, "start-open-deep-research.sh")], {
    encoding: "utf8",
    env: {
      ...process.env,
      ODR_TEST_EXEC_LOG: path.join(fixture, "exec.log"),
      OPEN_DEEP_RESEARCH_BROKEN_VENV_DIR: brokenRoot,
      OPEN_DEEP_RESEARCH_UV_BIN: fakeUv
    }
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    fs.existsSync(path.join(odrDir, ".venv", "rebuilt")),
    true,
    JSON.stringify({ stdout: result.stdout, stderr: result.stderr, entries: fs.readdirSync(odrDir) })
  );
  assert.equal(fs.readdirSync(brokenRoot).length, 1);
  assert.equal(fs.existsSync(path.join(brokenRoot, fs.readdirSync(brokenRoot)[0])), true);
  assert.match(fs.readFileSync(path.join(fixture, "exec.log"), "utf8"), /langgraph dev/);
  assert.match(result.stderr, /Archived invalid Open Deep Research environment/);
  assert.match(result.stderr, /Rebuilding Open Deep Research environment from uv\.lock/);
});
