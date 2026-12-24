#!/usr/bin/env node

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const { parse } = require("@babel/parser");
const { writeJson, writeStderr, writeStdout } = cliOutput;

const PROFILE_RULES = Object.freeze([
  ["architecture", /architecture|baseline/],
  ["frontend", /(?:app-|company-directory-|entry-detail-|wiki-directory-|person-frontend-modules)/],
  ["quality", /(?:quality|wiki-lint|wiki-text-normalizer|content-quality|draft-quality|company-intro-schema)/],
  ["contract", /(?:api-|routes?|repository|store|postgres|state-access|state-reader|state-adapter|client|route|worker-runtime|readiness|governance)/],
  ["integration", /(?:ingest|workflow|radar|feishu|weekly|batch|worker|pipeline|regeneration)/]
]);

export function parseArgs(argv = [], env = process.env) {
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
    testsDir: path.resolve(String(args.dir || env.TEST_GOVERNANCE_DIR || "tests")),
    maxLines: parsePositiveInt(args["max-lines"] || env.TEST_GOVERNANCE_MAX_LINES, 600),
    maxTests: parsePositiveInt(args["max-tests"] || env.TEST_GOVERNANCE_MAX_TESTS, 25),
    top: parsePositiveInt(args.top || env.TEST_GOVERNANCE_TOP, 20),
    json: args.json === "1" || args.json === true,
    fail: args.fail === "1" || env.TEST_GOVERNANCE_FAIL === "1"
  };
}

export async function runTestGovernanceAudit(options = {}) {
  const files = await listTestFiles(options.testsDir || path.resolve("tests"));
  const records = [];
  for (const file of files) {
    const source = await fs.readFile(file, "utf8");
    records.push(analyzeTestFile(file, source, options));
  }
  return buildAuditResult(records, options);
}

export function analyzeTestFile(file, source = "", options = {}) {
  const relativePath = toRelative(file);
  const lines = String(source || "").split(/\r?\n/);
  const titles = extractTestTitles(source);
  const importsHelpers = /require\(["']\.\/helpers\/|from ["']\.\/helpers\//.test(source);
  const importsFixtures = /require\(["']\.\/fixtures\/|from ["']\.\/fixtures\//.test(source);
  const inlineObjectBlocks = countInlineObjectBlocks(source);
  const repeatedObjectShapes = countRepeatedObjectShapes(source);
  return {
    file: relativePath,
    profile: classifyTestProfile(relativePath),
    lines: lines.length,
    tests: titles.length,
    titles,
    importsHelpers,
    importsFixtures,
    inlineObjectBlocks,
    repeatedObjectShapes,
    overLineBudget: lines.length > Number(options.maxLines || 600),
    overTestBudget: titles.length > Number(options.maxTests || 25)
  };
}

export function buildAuditResult(records = [], options = {}) {
  const duplicateTitles = findDuplicateTitles(records);
  const profileCounts = countBy(records, "profile");
  const largestFiles = topBy(records, "lines", options.top || 20);
  const mostTests = topBy(records, "tests", options.top || 20);
  const fixtureCandidates = records
    .filter((item) => item.repeatedObjectShapes >= 5 && !item.importsFixtures && !item.importsHelpers)
    .sort((a, b) => b.repeatedObjectShapes - a.repeatedObjectShapes)
    .slice(0, options.top || 20);
  const overBudgetFiles = records.filter((item) => item.overLineBudget || item.overTestBudget);
  const backlog = buildBacklog({ overBudgetFiles, duplicateTitles, fixtureCandidates });
  return {
    ok: overBudgetFiles.length === 0 && duplicateTitles.length === 0,
    checkedFiles: records.length,
    totalTests: records.reduce((sum, item) => sum + item.tests, 0),
    profileCounts,
    budgets: {
      maxLines: Number(options.maxLines || 600),
      maxTests: Number(options.maxTests || 25)
    },
    overBudgetFiles: overBudgetFiles.map(summarizeFile),
    duplicateTitles,
    largestFiles: largestFiles.map(summarizeFile),
    mostTests: mostTests.map(summarizeFile),
    fixtureCandidates: fixtureCandidates.map((item) => ({
      file: item.file,
      inlineObjectBlocks: item.inlineObjectBlocks,
      repeatedObjectShapes: item.repeatedObjectShapes,
      lines: item.lines,
      tests: item.tests
    })),
    backlog
  };
}

function buildBacklog({ overBudgetFiles = [], duplicateTitles = [], fixtureCandidates = [] } = {}) {
  const backlog = [];
  for (const item of overBudgetFiles.slice(0, 10)) {
    backlog.push({
      kind: item.overLineBudget ? "split-large-test-file" : "split-many-test-cases",
      file: item.file,
      reason: `${item.lines} lines, ${item.tests} tests`,
      action: "拆成领域更小的 test 文件，公共 setup 下沉到 tests/helpers。"
    });
  }
  for (const item of duplicateTitles.slice(0, 10)) {
    backlog.push({
      kind: "dedupe-test-title",
      title: item.title,
      reason: `${item.count} files share the same title`,
      action: "确认是否重复覆盖同一行为；保留离 bug 最近的一层。"
    });
  }
  for (const item of fixtureCandidates.slice(0, 10)) {
    backlog.push({
      kind: "extract-fixture-builder",
      file: item.file,
      reason: `${item.repeatedObjectShapes} repeated object shapes across ${item.inlineObjectBlocks} inline object blocks`,
      action: "把重复大对象迁移到 tests/helpers 或 tests/fixtures。"
    });
  }
  return backlog;
}

async function listTestFiles(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "fixtures" || entry.name === "helpers") continue;
      files.push(...await listTestFiles(fullPath));
    } else if (entry.name.endsWith(".test.js")) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

function extractTestTitles(source = "") {
  const titles = [];
  const pattern = /\b(?:test|it)\s*\(\s*(["'`])((?:\\.|(?!\1).)*)\1/g;
  let match;
  while ((match = pattern.exec(source))) {
    titles.push(match[2].replace(/\\(["'`])/g, "$1"));
  }
  return titles;
}

function countInlineObjectBlocks(source = "") {
  const matches = String(source || "").match(/(?:const|let|var)\s+[A-Za-z0-9_$]+\s*=\s*\{/g);
  return matches ? matches.length : 0;
}

function countRepeatedObjectShapes(source = "") {
  let ast;
  try {
    ast = parse(String(source || ""), { sourceType: "unambiguous", plugins: ["jsx"] });
  } catch {
    return 0;
  }
  const counts = new Map();
  walkAst(ast, (node) => {
    if (node.type !== "ObjectExpression") return;
    const keys = node.properties
      .filter((property) => property.type === "ObjectProperty" && !property.computed)
      .map((property) => property.key.name || property.key.value)
      .filter(Boolean)
      .sort();
    if (keys.length < 8) return;
    const signature = keys.join("|");
    counts.set(signature, (counts.get(signature) || 0) + 1);
  });
  return [...counts.values()].filter((count) => count >= 3).reduce((sum, count) => sum + count, 0);
}

function walkAst(value, visitor) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) walkAst(item, visitor);
    return;
  }
  if (typeof value.type === "string") visitor(value);
  for (const [key, child] of Object.entries(value)) {
    if (["loc", "start", "end", "extra", "errors", "comments", "tokens"].includes(key)) continue;
    walkAst(child, visitor);
  }
}

function findDuplicateTitles(records = []) {
  const byTitle = new Map();
  for (const record of records) {
    for (const title of record.titles) {
      if (!byTitle.has(title)) byTitle.set(title, new Set());
      byTitle.get(title).add(record.file);
    }
  }
  return Array.from(byTitle.entries())
    .filter(([, files]) => files.size > 1)
    .map(([title, files]) => ({ title, count: files.size, files: Array.from(files).sort() }))
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
}

function classifyTestProfile(file = "") {
  for (const [profile, pattern] of PROFILE_RULES) {
    if (pattern.test(file)) return profile;
  }
  return "unit";
}

function countBy(records = [], field) {
  return records.reduce((acc, item) => {
    const key = item[field] || "unknown";
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
}

function topBy(records = [], field, limit = 20) {
  return records
    .slice()
    .sort((a, b) => Number(b[field] || 0) - Number(a[field] || 0))
    .slice(0, limit);
}

function summarizeFile(item = {}) {
  return {
    file: item.file,
    profile: item.profile,
    lines: item.lines,
    tests: item.tests,
    importsHelpers: item.importsHelpers,
    importsFixtures: item.importsFixtures
  };
}

function toRelative(file) {
  return path.relative(process.cwd(), file).replaceAll(path.sep, "/");
}

function parsePositiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function writeTextSummary(result = {}) {
  writeStdout(`checked=${result.checkedFiles} tests=${result.totalTests} ok=${result.ok}`);
  writeStdout(`profiles=${JSON.stringify(result.profileCounts)}`);
  for (const item of result.backlog.slice(0, 20)) {
    writeStdout(`${item.kind}: ${item.file || item.title} - ${item.reason}`);
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2), process.env);
  const result = await runTestGovernanceAudit(options);
  if (options.json) writeJson(result);
  else writeTextSummary(result);
  if (options.fail && !result.ok) process.exitCode = 1;
}

const currentFile = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === currentFile) {
  main().catch((error) => {
    writeStderr(error?.stack || error?.message || error);
    process.exit(1);
  });
}
