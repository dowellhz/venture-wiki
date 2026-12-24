#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import riskManifest from "../shared/data-consistency-risk-manifest.js";

const { matchDataConsistencyRiskAreas } = riskManifest;

const DATA_BACKUP_PATH_PATTERNS = Object.freeze([
  "sql/",
  "storage/",
  "scripts/ensure-postgres-schema.js",
  "scripts/migrations/",
  "scripts/backfill-",
  "scripts/apply-",
  "scripts/reconcile-"
]);

export function decideDeploymentBackupPolicy(options = {}) {
  const mode = normalizeMode(options.mode);
  const files = normalizeFiles(options.files);
  if (mode === "always") {
    return {
      required: true,
      mode,
      reason: "forced by backup mode",
      matchedFiles: files
    };
  }
  if (options.baselineKnown === false) {
    return {
      required: true,
      mode,
      reason: "previous deployment commit is unavailable",
      matchedFiles: []
    };
  }

  const directMatches = files.filter((file) =>
    DATA_BACKUP_PATH_PATTERNS.some((pattern) => matchesPath(file, pattern))
  );
  const riskMatches = matchDataConsistencyRiskAreas(files)
    .flatMap((match) => match.matchedFiles || []);
  const matchedFiles = normalizeFiles([...directMatches, ...riskMatches]);
  return {
    required: matchedFiles.length > 0,
    mode,
    reason: matchedFiles.length
      ? `data-sensitive changes: ${matchedFiles.join(", ")}`
      : "no data-sensitive changes",
    matchedFiles
  };
}

export function collectChangedFiles(baseRef, headRef = "HEAD", runCommand = defaultRunCommand) {
  const base = String(baseRef || "").trim();
  const head = String(headRef || "HEAD").trim();
  if (!base || !refExists(base, runCommand) || !refExists(head, runCommand)) {
    return { baselineKnown: false, files: [] };
  }
  const result = runCommand(["diff", "--name-only", "--diff-filter=ACDMRTUXB", `${base}..${head}`]);
  if (result.status !== 0) return { baselineKnown: false, files: [] };
  return {
    baselineKnown: true,
    files: normalizeFiles(String(result.stdout || "").split(/\r?\n/))
  };
}

function refExists(ref, runCommand) {
  return runCommand(["cat-file", "-e", `${ref}^{commit}`]).status === 0;
}

function defaultRunCommand(args) {
  const result = spawnSync("git", args, {
    cwd: process.cwd(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"]
  });
  return {
    status: result.status ?? 1,
    stdout: result.stdout || "",
    stderr: result.stderr || ""
  };
}

function normalizeMode(value) {
  const mode = String(value || "auto").trim().toLowerCase();
  if (mode === "auto" || mode === "always") return mode;
  throw new Error(`unsupported deployment backup mode: ${mode}`);
}

function normalizeFiles(files = []) {
  return Array.from(new Set((files || [])
    .map((file) => String(file || "").trim().replaceAll("\\", "/").replace(/^\.\//, ""))
    .filter(Boolean)));
}

function matchesPath(file, pattern) {
  if (pattern.endsWith("/")) return file.startsWith(pattern);
  if (pattern.endsWith("-")) return file.startsWith(pattern);
  return file === pattern;
}

function parseArgs(argv = [], env = process.env) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) args[key] = "1";
    else {
      args[key] = next;
      index += 1;
    }
  }
  return {
    baseRef: String(args["base-ref"] || "").trim(),
    headRef: String(args["head-ref"] || "HEAD").trim(),
    mode: String(args.mode || env.DEPLOY_BACKUP_MODE || "auto").trim(),
    output: String(args.output || "json").trim()
  };
}

function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  const changed = collectChangedFiles(options.baseRef, options.headRef);
  const policy = decideDeploymentBackupPolicy({
    files: changed.files,
    baselineKnown: changed.baselineKnown,
    mode: options.mode
  });
  if (options.output === "required") {
    process.stdout.write(policy.required ? "1" : "0");
    return;
  }
  if (options.output === "reason") {
    process.stdout.write(policy.reason);
    return;
  }
  process.stdout.write(`${JSON.stringify({ ...policy, files: changed.files }, null, 2)}\n`);
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error?.stack || error?.message || error}\n`);
    process.exitCode = 1;
  }
}
