"use strict";

const ALLOWED_TYPES = new Set([
  "feat",
  "fix",
  "refactor",
  "test",
  "docs",
  "chore",
  "style",
  "perf",
  "revert"
]);

const CONVENTIONAL_COMMIT_RE = /^([a-z]+)(\([a-z0-9-]+\))?: .{5,}$/;

function firstMeaningfulLine(message) {
  return String(message || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith("#")) || "";
}

function validateCommitMessage(message) {
  const subject = firstMeaningfulLine(message);
  if (!subject) {
    return { ok: false, reason: "commit message is empty" };
  }
  if (/^Merge\b/.test(subject) || /^Revert\b/.test(subject)) {
    return { ok: true, subject };
  }
  const match = subject.match(CONVENTIONAL_COMMIT_RE);
  if (!match || !ALLOWED_TYPES.has(match[1])) {
    return {
      ok: false,
      subject,
      reason: "commit message must use Conventional Commits"
    };
  }
  return { ok: true, subject };
}

function formatCommitMessageHelp() {
  return [
    "Commit message 格式不对。",
    "",
    "允许的格式：",
    "  feat(ingest): 支持批量导入自动去重",
    "  fix(entry): 修复草稿发布后 sourceIds 丢失",
    "  refactor(postgres): 抽取 BasePostgresStore 基类",
    "  test(crawler): 补充 Bocha provider 单元测试",
    "  docs: 更新 AGENTS.md",
    "  chore: 升级依赖版本",
    "",
    "格式：<type>(<scope>): <至少5个字符的描述>"
  ].join("\n");
}

module.exports = {
  ALLOWED_TYPES,
  firstMeaningfulLine,
  formatCommitMessageHelp,
  validateCommitMessage
};
