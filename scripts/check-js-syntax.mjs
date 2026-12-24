import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { spawn } from "node:child_process";

import cliOutput from "../shared/cli-output.js";
const { writeStdout, writeStderr } = cliOutput;

const ROOT = process.cwd();
const SKIP_DIRS = new Set([
  ".git",
  ".agents",
  ".codex",
  ".venv",
  "data",
  "node_modules",
  "tmp",
  "vendor"
]);
const JS_EXTENSIONS = new Set([".js", ".mjs"]);

function listJavaScriptFiles(dir) {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith(".") && !SKIP_DIRS.has(entry.name)) files.push(...listJavaScriptFiles(path));
      continue;
    }
    if (!entry.isFile()) continue;
    const dot = entry.name.lastIndexOf(".");
    const extension = dot >= 0 ? entry.name.slice(dot) : "";
    if (JS_EXTENSIONS.has(extension)) files.push(path);
  }
  return files;
}

function fileExists(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

const files = listJavaScriptFiles(ROOT).sort();
const concurrency = Math.max(1, Math.min(16, Number(process.env.WIKI_SYNTAX_CONCURRENCY || 8)));
const failures = (await runWithConcurrency(files, concurrency, checkJavaScriptFile)).filter(Boolean);

if (failures.length) {
  for (const failure of failures) {
    writeStderr(`\n${failure.file}`);
    writeStderr(failure.output);
  }
  process.exit(1);
}

const packageJson = join(ROOT, "package.json");
const suffix = fileExists(packageJson) ? "" : " (package.json not found)";
writeStdout(`Checked ${files.length} JavaScript files${suffix}.`);

function isModuleSyntaxFile(file) {
  return relative(ROOT, file).startsWith(`frontend${"/"}`);
}

async function runWithConcurrency(items, limit, run) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await run(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function checkJavaScriptFile(file) {
  const moduleSyntax = isModuleSyntaxFile(file);
  const args = moduleSyntax ? ["--input-type=module", "--check", "-"] : ["--check", file];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.once("error", (error) => resolve({ file: relative(ROOT, file), output: error.stack || error.message }));
    child.once("exit", (code) => resolve(code === 0 ? null : {
      file: relative(ROOT, file),
      output: [stdout, stderr].filter(Boolean).join("\n").trim()
    }));
    if (moduleSyntax) child.stdin.end(readFileSync(file, "utf8"));
    else child.stdin.end();
  });
}
