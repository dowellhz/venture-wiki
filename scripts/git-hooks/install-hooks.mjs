#!/usr/bin/env node
import { spawnSync } from "node:child_process";

import cliOutput from "../../shared/cli-output.js";
const { writeStdout } = cliOutput;

const inGitRepo = spawnSync("git", ["rev-parse", "--git-dir"], {
  cwd: process.cwd(),
  encoding: "utf8",
  stdio: "ignore"
}).status === 0;

if (!inGitRepo) {
  writeStdout("Git hooks install skipped: not inside a Git repository.");
  process.exit(0);
}

const result = spawnSync("git", ["config", "core.hooksPath", ".husky"], {
  cwd: process.cwd(),
  encoding: "utf8",
  stdio: "inherit"
});

if (result.status !== 0) {
  process.exit(result.status || 1);
}

writeStdout("Git hooks installed: core.hooksPath=.husky");
