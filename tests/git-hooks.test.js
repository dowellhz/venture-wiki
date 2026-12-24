"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  firstMeaningfulLine,
  validateCommitMessage
} = require("../scripts/git-hooks/commit-message.js");

test("commit message validator accepts conventional commits", () => {
  assert.equal(validateCommitMessage("fix(entry): 修复草稿发布后 sourceIds 丢失").ok, true);
  assert.equal(validateCommitMessage("docs: 更新 AGENTS.md").ok, true);
  assert.equal(validateCommitMessage("refactor(postgres): 抽取 BasePostgresStore 基类").ok, true);
});

test("commit message validator rejects vague messages", () => {
  const result = validateCommitMessage("update");
  assert.equal(result.ok, false);
  assert.match(result.reason, /Conventional Commits/);
});

test("commit message validator ignores comment lines", () => {
  assert.equal(firstMeaningfulLine("# Please enter the commit message\n\nfix(auth): 修复会话校验"), "fix(auth): 修复会话校验");
});

test("commit message validator allows generated merge and revert subjects", () => {
  assert.equal(validateCommitMessage("Merge branch 'main' into feature").ok, true);
  assert.equal(validateCommitMessage("Revert \"fix(entry): 修复草稿发布\"").ok, true);
});

test("tracked git hook wrappers are present", () => {
  const rootDir = path.resolve(__dirname, "..");
  for (const hook of ["pre-commit", "commit-msg", "pre-push"]) {
    const hookPath = path.join(rootDir, ".husky", hook);
    const text = fs.readFileSync(hookPath, "utf8");
    assert.match(text, /scripts\/git-hooks\/run-hook\.mjs/);
  }
});

test("pre-commit checks only staged files while pre-push keeps the complete release gate", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "scripts", "git-hooks", "run-hook.mjs"), "utf8");
  const preCommit = source.slice(source.indexOf('"pre-commit"'), source.indexOf('"pre-push"'));

  assert.match(preCommit, /check:staged/);
  assert.doesNotMatch(preCommit, /check:syntax|run", "lint/);
  assert.match(source, /"pre-push"[\s\S]*check:ci/);
});

test("staged source checks select supported files and reject source pollution", async () => {
  const {
    inspectStagedText,
    selectStagedJavaScriptFiles,
    selectStagedSourceFiles
  } = await import("../scripts/git-hooks/check-staged-files.mjs");
  const files = ["weekly-financing/service.js", "docs/design.md", "vendor/bundle.js", "package-lock.json", ".husky/pre-push"];

  assert.deepEqual(selectStagedSourceFiles(files), ["weekly-financing/service.js", ".husky/pre-push"]);
  assert.deepEqual(selectStagedJavaScriptFiles(files), ["weekly-financing/service.js"]);
  assert.deepEqual(inspectStagedText("service.js", "const ok = true;\n"), []);
  const directConsole = ["console", "log"].join(".");
  assert.equal(inspectStagedText("service.js", `${directConsole}('x'); \r\n`).length, 3);
});
