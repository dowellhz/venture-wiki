#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cliOutput from "../shared/cli-output.js";

const { writeStderr, writeStdout } = cliOutput;
const DEFAULT_MAX_AGE_HOURS = 24;
const ALLOWED_PROFILES = new Set(["ci", "release"]);

export function validateReleaseAttestation(attestation, current, options = {}) {
  if (!attestation || typeof attestation !== "object") return { ok: false, reason: "验收凭证不存在" };
  if (current.dirty) return { ok: false, reason: "工作区存在未提交修改" };
  if (!ALLOWED_PROFILES.has(attestation.profile)) return { ok: false, reason: "验收凭证 profile 无效" };
  if (!attestation.tree || attestation.tree !== current.tree) return { ok: false, reason: "Git tree 与验收凭证不一致" };
  if (!attestation.nodeVersion || attestation.nodeVersion !== current.nodeVersion) return { ok: false, reason: "Node.js 版本与验收时不一致" };
  const checkedAtMs = Date.parse(attestation.checkedAt || "");
  const maxAgeMs = Number(options.maxAgeMs) || DEFAULT_MAX_AGE_HOURS * 60 * 60 * 1000;
  if (!Number.isFinite(checkedAtMs)) return { ok: false, reason: "验收时间无效" };
  if (current.nowMs - checkedAtMs > maxAgeMs) return { ok: false, reason: "验收凭证已过期" };
  if (checkedAtMs > current.nowMs + 60_000) return { ok: false, reason: "验收时间晚于当前时间" };
  return { ok: true, reason: "Git tree 已通过完整发布检查" };
}

export function buildReleaseAttestation(current, profile, checkedAt = new Date()) {
  if (!ALLOWED_PROFILES.has(profile)) throw new Error(`unsupported release check profile: ${profile}`);
  return {
    version: 1,
    tree: current.tree,
    nodeVersion: current.nodeVersion,
    profile,
    checkedAt: checkedAt.toISOString()
  };
}

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function readCurrentState(cwd = process.cwd()) {
  return {
    tree: git(["rev-parse", "HEAD^{tree}"], cwd),
    dirty: Boolean(git(["status", "--porcelain", "--untracked-files=normal"], cwd)),
    nodeVersion: process.version,
    nowMs: Date.now()
  };
}

export function buildAttestationPath({ cwd = process.cwd(), commonDir = ".git", tree = "" } = {}) {
  const safeTree = String(tree || "").trim();
  if (!/^[a-f0-9]{40}$/i.test(safeTree)) throw new Error("Git tree must be a full 40-character hash");
  return path.resolve(cwd, commonDir, "release-check-attestations", `${safeTree}.json`);
}

function resolveAttestationPath(cwd = process.cwd(), tree = "") {
  return buildAttestationPath({
    cwd,
    commonDir: git(["rev-parse", "--git-common-dir"], cwd),
    tree
  });
}

function readAttestation(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function writeAttestation(filePath, attestation) {
  mkdirSync(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp-${process.pid}`;
  writeFileSync(tempPath, `${JSON.stringify(attestation, null, 2)}\n`, { mode: 0o600 });
  renameSync(tempPath, filePath);
}

function parseCli(argv = process.argv.slice(2)) {
  const command = argv[0] || "verify";
  const values = {};
  for (let index = 1; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith("--")) continue;
    const next = argv[index + 1];
    values[key.slice(2)] = next && !next.startsWith("--") ? argv[++index] : "1";
  }
  return { command, values };
}

function main() {
  const { command, values } = parseCli();
  const cwd = process.cwd();
  const current = readCurrentState(cwd);
  const filePath = resolveAttestationPath(cwd, current.tree);
  if (command === "record") {
    if (current.dirty) {
      writeStdout("发布检查已通过；工作区不干净，未生成可复用验收凭证。\n");
      return;
    }
    const profile = String(values.profile || "release");
    writeAttestation(filePath, buildReleaseAttestation(current, profile));
    writeStdout(`已记录发布验收凭证：${profile} ${current.tree.slice(0, 12)}\n`);
    return;
  }
  if (command !== "verify") throw new Error(`unknown command: ${command}`);
  const maxAgeHours = Math.max(1, Number(values["max-age-hours"]) || DEFAULT_MAX_AGE_HOURS);
  const result = validateReleaseAttestation(readAttestation(filePath), current, {
    maxAgeMs: maxAgeHours * 60 * 60 * 1000
  });
  (result.ok ? writeStdout : writeStderr)(`${result.reason}${result.ok ? `：${current.tree.slice(0, 12)}` : ""}\n`);
  if (!result.ok) process.exitCode = 1;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  try {
    main();
  } catch (error) {
    writeStderr(`发布验收凭证处理失败：${error.message}\n`);
    process.exitCode = 1;
  }
}
