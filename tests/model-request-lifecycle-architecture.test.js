"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const COVERAGE_DOC = path.join(ROOT, "docs", "radar-model-budget-coverage.md");
const IGNORED_DIRECTORIES = new Set([
  ".git", "data", "docs", "frontend", "node_modules", "output", "scripts", "tests"
]);
const EXECUTOR_PATH = "ai/model-request-executor.js";
const TABLE_HEADING = "## 直接模型调用生命周期清单（权威）";
const HTTP_TABLE_HEADING = "## 原生 HTTP 外部调用生命周期清单（权威）";
const ALLOWED_LIFECYCLES = /^(持久任务|调用方持久单元|请求\/事件\/会话|基础适配器)$/;

test("every direct production model request has one documented lifecycle classification", () => {
  const callers = findDirectModelRequestCallers(ROOT);
  const classifications = readLifecycleClassifications(fs.readFileSync(COVERAGE_DOC, "utf8"));
  const documentedPaths = classifications.map((item) => item.file).sort();

  assert.deepEqual(documentedPaths, callers);
  assert.equal(new Set(documentedPaths).size, documentedPaths.length);
  for (const item of classifications) {
    assert.match(item.lifecycle, ALLOWED_LIFECYCLES);
    assert.ok(item.reason.length >= 8, `${item.file} 缺少生命周期依据`);
  }
});

test("every native production HTTP call has one documented lifecycle classification", () => {
  const callers = findNativeHttpCallers(ROOT);
  const classifications = readHttpLifecycleClassifications(fs.readFileSync(COVERAGE_DOC, "utf8"));
  const documented = classifications
    .map(({ file, callCount }) => ({ file, callCount }))
    .sort((left, right) => left.file.localeCompare(right.file));

  assert.deepEqual(documented, callers);
  assert.equal(new Set(documented.map((item) => item.file)).size, documented.length);
  for (const item of classifications) {
    assert.ok(item.kind.length >= 2, `${item.file} 缺少调用类型`);
    assert.match(item.lifecycle, ALLOWED_LIFECYCLES);
    assert.ok(item.reason.length >= 12, `${item.file} 缺少外部调用边界依据`);
  }
});

function findDirectModelRequestCallers(rootDir) {
  const files = [];
  walk(rootDir, files);
  return files
    .map((file) => path.relative(rootDir, file).split(path.sep).join("/"))
    .filter((file) => file !== EXECUTOR_PATH)
    .filter((file) => /executeModelRequest\s*\(/.test(fs.readFileSync(path.join(rootDir, file), "utf8")))
    .sort();
}

function findNativeHttpCallers(rootDir) {
  const files = [];
  walk(rootDir, files);
  return files.flatMap((absolutePath) => {
    const source = fs.readFileSync(absolutePath, "utf8");
    const calls = source.match(/\bawait\s+(?:fetch|fetchImpl)\s*\(/g) || [];
    if (!calls.length) return [];
    return [{
      file: path.relative(rootDir, absolutePath).split(path.sep).join("/"),
      callCount: calls.length
    }];
  }).sort((left, right) => left.file.localeCompare(right.file));
}

function walk(directory, files) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!entry.name.startsWith(".") && !IGNORED_DIRECTORIES.has(entry.name)) {
        walk(path.join(directory, entry.name), files);
      }
      continue;
    }
    if (entry.isFile() && /\.(?:js|mjs)$/.test(entry.name)) files.push(path.join(directory, entry.name));
  }
}

function readLifecycleClassifications(markdown) {
  const start = markdown.indexOf(TABLE_HEADING);
  assert.notEqual(start, -1, "缺少直接模型调用生命周期清单");
  const remainder = markdown.slice(start + TABLE_HEADING.length);
  const end = remainder.search(/\n##\s/);
  const section = end === -1 ? remainder : remainder.slice(0, end);
  return section.split("\n").flatMap((line) => {
    const match = line.match(/^\| `([^`]+\.(?:js|mjs))` \| ([^|]+) \| ([^|]+) \|$/);
    return match ? [{ file: match[1], lifecycle: match[2].trim(), reason: match[3].trim() }] : [];
  });
}

function readHttpLifecycleClassifications(markdown) {
  const start = markdown.indexOf(HTTP_TABLE_HEADING);
  assert.notEqual(start, -1, "缺少原生 HTTP 外部调用生命周期清单");
  const remainder = markdown.slice(start + HTTP_TABLE_HEADING.length);
  const end = remainder.search(/\n##\s/);
  const section = end === -1 ? remainder : remainder.slice(0, end);
  return section.split("\n").flatMap((line) => {
    const match = line.match(/^\| `([^`]+\.(?:js|mjs))` \| (\d+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \|$/);
    return match ? [{
      file: match[1],
      callCount: Number(match[2]),
      kind: match[3].trim(),
      lifecycle: match[4].trim(),
      reason: match[5].trim()
    }] : [];
  });
}
