#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

import cliOutput from "../../shared/cli-output.js";
const { writeStdout, writeStderr } = cliOutput;

const require = createRequire(import.meta.url);
const { formatCommitMessageHelp, validateCommitMessage } = require("./commit-message.js");
const { getRuntimeEnvObject } = require("../../shared/runtime-config.js");

const hook = process.argv[2] || "";

const commands = {
  "pre-commit": [
    ["npm", ["run", "check:staged"], "检查暂存文件"],
    ["node", ["scripts/public-source.mjs", "--staged"], "检查公开源码范围"]
  ],
  "pre-push": [
    ["npm", ["run", "security:audit"], "核对生产依赖安全公告"],
    ["npm", ["run", "check:ci"], "运行发布质量门"]
  ]
};

if (hook === "commit-msg") {
  runCommitMessageHook(process.argv[3]);
} else if (commands[hook]) {
  runCommandHook(commands[hook]);
} else {
  writeStderr(`Unknown git hook: ${hook || "(missing)"}`);
  process.exit(2);
}

function runCommandHook(items) {
  for (const [command, args, label] of items) {
    writeStdout(`-> ${label}...`);
    const result = spawnSync(command, args, {
      cwd: process.cwd(),
      env: getRuntimeEnvObject(),
      stdio: "inherit",
      shell: process.platform === "win32"
    });
    if (result.status !== 0) {
      process.exit(result.status || 1);
    }
  }
  writeStdout("✓ Git hook checks passed.");
}

function runCommitMessageHook(messageFile) {
  if (!messageFile) {
    writeStderr("Missing commit message file.");
    process.exit(2);
  }
  let message = "";
  try {
    message = readFileSync(messageFile, "utf8");
  } catch (error) {
    writeStderr(`Cannot read commit message file: ${error.message}`);
    process.exit(2);
  }
  const result = validateCommitMessage(message);
  if (!result.ok) {
    writeStderr(formatCommitMessageHelp());
    if (result.subject) writeStderr(`\n当前提交信息：${result.subject}`);
    process.exit(1);
  }
}
