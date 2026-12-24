"use strict";

const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { Result } = require("../shared/result.js");

function createBackupRestorePointVerifier(deps = {}) {
  const run = deps.runCommand || defaultRunCommand;
  const projectDir = path.resolve(String(deps.projectDir || process.cwd()));

  async function verifyRestorePoint(point = {}) {
    if (!point.postgres?.path || !point.checksum?.path) {
      return Result.fail("restore point is incomplete", { id: point.id || "" });
    }
    const checksum = run("sha256sum", ["--check", point.checksum.path], { cwd: projectDir });
    if (checksum.status !== 0) {
      return Result.fail(checksum.stderr || checksum.stdout || "checksum verification failed", { id: point.id || "" });
    }
    const restore = run("pg_restore", ["--list", point.postgres.path], { cwd: projectDir });
    if (restore.status !== 0) {
      return Result.fail(restore.stderr || restore.stdout || "pg_restore verification failed", { id: point.id || "" });
    }
    return Result.ok({ id: point.id || "" });
  }

  return { verifyRestorePoint };
}

function defaultRunCommand(command, args, options) {
  const result = spawnSync(command, args, { ...options, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  if (result.error) return { status: 1, stderr: result.error.message, stdout: "" };
  return { status: result.status ?? 1, stdout: result.stdout || "", stderr: result.stderr || "" };
}

module.exports = {
  createBackupRestorePointVerifier,
  defaultRunCommand
};
