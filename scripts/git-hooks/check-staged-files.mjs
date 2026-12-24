#!/usr/bin/env node

import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";

import cliOutput from "../../shared/cli-output.js";

const { writeStderr, writeStdout } = cliOutput;
const CHECKED_EXTENSIONS = new Set([".cjs", ".css", ".html", ".js", ".json", ".mjs", ".sh"]);
const JAVASCRIPT_EXTENSIONS = new Set([".cjs", ".js", ".mjs"]);
const SKIP_PREFIXES = ["data/", "node_modules/", "output/", "tmp/", "vendor/"];
const SKIP_FILES = new Set(["package-lock.json"]);
const DIRECT_CONSOLE_PATTERN = /\bconsole\.(log|warn|error)\b/;

export function selectStagedSourceFiles(files = []) {
  return files.filter((file) => {
    if (!file || SKIP_FILES.has(file) || SKIP_PREFIXES.some((prefix) => file.startsWith(prefix))) return false;
    return CHECKED_EXTENSIONS.has(path.extname(file)) || file.startsWith(".husky/");
  });
}

export function selectStagedJavaScriptFiles(files = []) {
  return selectStagedSourceFiles(files).filter((file) => JAVASCRIPT_EXTENSIONS.has(path.extname(file)));
}

export function inspectStagedText(file, text = "") {
  const failures = [];
  const lines = String(text).split(/\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].replace(/\r$/, "");
    if (/[ \t]$/.test(line)) failures.push(`${file}:${index + 1}: trailing whitespace`);
    if (/^(<<<<<<<|=======|>>>>>>>)($| )/.test(line)) failures.push(`${file}:${index + 1}: merge conflict marker`);
    if (DIRECT_CONSOLE_PATTERN.test(line)) {
      failures.push(`${file}:${index + 1}: use shared logger or cli-output instead of direct console`);
    }
  }
  if (/\r\n/.test(text)) failures.push(`${file}: CRLF line endings`);
  return failures;
}

function listStagedFiles(cwd) {
  return execFileSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"], {
    cwd,
    encoding: "utf8"
  }).split("\0").filter(Boolean);
}

function readStagedFile(cwd, file) {
  return execFileSync("git", ["show", `:${file}`], { cwd, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
}

function inspectSyntax(cwd, files, contents) {
  const failures = [];
  for (const file of files) {
    const moduleSyntax = file.startsWith("frontend/") || path.extname(file) === ".mjs";
    const args = moduleSyntax ? ["--input-type=module", "--check", "-"] : ["--check", "-"];
    const result = spawnSync(process.execPath, args, {
      cwd,
      input: contents.get(file),
      encoding: "utf8"
    });
    if (result.status !== 0) failures.push(`${file}:\n${String(result.stderr || result.stdout || "syntax check failed").trim()}`);
  }
  return failures;
}

async function inspectEslint(cwd, files, contents) {
  if (!files.length) return [];
  const eslint = new ESLint({ cwd, warnIgnored: false });
  const results = [];
  for (const file of files) {
    results.push(...await eslint.lintText(contents.get(file), { filePath: path.join(cwd, file) }));
  }
  if (!results.some((result) => result.errorCount || result.warningCount)) return [];
  const formatter = await eslint.loadFormatter("stylish");
  return [await formatter.format(results)];
}

export async function runStagedChecks({ cwd = process.cwd() } = {}) {
  const stagedFiles = listStagedFiles(cwd);
  const sourceFiles = selectStagedSourceFiles(stagedFiles);
  const javascriptFiles = selectStagedJavaScriptFiles(stagedFiles);
  if (!sourceFiles.length) {
    writeStdout("No staged source files require checks.");
    return { ok: true, stagedFiles: stagedFiles.length, checkedFiles: 0 };
  }

  const contents = new Map(sourceFiles.map((file) => [file, readStagedFile(cwd, file)]));
  const failures = sourceFiles.flatMap((file) => inspectStagedText(file, contents.get(file)));
  failures.push(...inspectSyntax(cwd, javascriptFiles, contents));
  failures.push(...await inspectEslint(cwd, javascriptFiles, contents));
  if (failures.length) {
    writeStderr(failures.filter(Boolean).join("\n"));
    return { ok: false, stagedFiles: stagedFiles.length, checkedFiles: sourceFiles.length };
  }
  writeStdout(`Checked ${sourceFiles.length} staged source files (${javascriptFiles.length} JavaScript).`);
  return { ok: true, stagedFiles: stagedFiles.length, checkedFiles: sourceFiles.length };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  runStagedChecks().then((result) => {
    if (!result.ok) process.exitCode = 1;
  }).catch((error) => {
    writeStderr(error.stack || error.message || String(error));
    process.exitCode = 1;
  });
}
