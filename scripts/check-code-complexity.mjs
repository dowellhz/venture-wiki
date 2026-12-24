#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import cliOutput from "../shared/cli-output.js";

const require = createRequire(import.meta.url);
const { parse } = require("@babel/parser");
const { writeStderr, writeStdout } = cliOutput;

const MAX_FUNCTION_LINES = 250;
const MAX_CYCLOMATIC_COMPLEXITY = 48;
const baseline = JSON.parse(fs.readFileSync(
  new URL("../tests/code-complexity.baseline.json", import.meta.url),
  "utf8"
));
const printBaseline = process.argv.includes("--print-baseline");
const FUNCTION_TYPES = new Set([
  "FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression",
  "ObjectMethod", "ClassMethod", "ClassPrivateMethod"
]);
const DECISION_TYPES = new Set([
  "IfStatement", "ForStatement", "ForInStatement", "ForOfStatement",
  "WhileStatement", "DoWhileStatement", "CatchClause", "ConditionalExpression"
]);

const files = execFileSync("git", ["ls-files", "*.js", "*.mjs", "*.cjs"], { encoding: "utf8" })
  .split(/\r?\n/)
  .filter(Boolean)
  .filter((file) => fs.existsSync(file))
  .filter((file) => !/^(tests|scripts|vendor)\//.test(file));
const failures = [];
const measurements = new Map();
let functionCount = 0;

for (const file of files) {
  const source = fs.readFileSync(file, "utf8");
  let ast;
  try {
    ast = parse(source, {
      sourceType: "unambiguous",
      plugins: ["jsx", "optionalChaining", "nullishCoalescingOperator"],
      errorRecovery: false
    });
  } catch (error) {
    failures.push(`${file}:${error.loc?.line || 1}: unable to analyze complexity: ${error.message}`);
    continue;
  }
  walk(ast, (node) => {
    if (!FUNCTION_TYPES.has(node.type)) return;
    functionCount += 1;
    const lines = Math.max(1, (node.loc?.end?.line || 1) - (node.loc?.start?.line || 1) + 1);
    const complexity = calculateComplexity(node);
    const name = functionName(node);
    if (isModuleWrapper(node, name)) return;
    const key = `${file}:${name}`;
    const current = measurements.get(key) || { lines: 0, complexity: 0 };
    current.lines = Math.max(current.lines, lines);
    current.complexity = Math.max(current.complexity, complexity);
    measurements.set(key, current);
  });
}

const nextBaseline = {};
for (const [key, measurement] of measurements) {
  const exceedsLines = measurement.lines > MAX_FUNCTION_LINES;
  const exceedsComplexity = measurement.complexity > MAX_CYCLOMATIC_COMPLEXITY;
  if (!exceedsLines && !exceedsComplexity) continue;
  nextBaseline[key] = measurement;
  if (printBaseline) continue;
  const allowance = baseline[key];
  if (!allowance) {
    failures.push(`${key}: new complexity debt exceeds ${MAX_FUNCTION_LINES} lines/${MAX_CYCLOMATIC_COMPLEXITY} complexity`);
    continue;
  }
  if (measurement.lines > allowance.lines || measurement.complexity > allowance.complexity) {
    failures.push(
      `${key}: complexity debt grew from ${allowance.lines} lines/${allowance.complexity}`
      + ` to ${measurement.lines} lines/${measurement.complexity}`
    );
  }
}

if (printBaseline) {
  process.stdout.write(`${JSON.stringify(nextBaseline, null, 2)}\n`);
  process.exit(0);
}

for (const key of Object.keys(baseline)) {
  if (!nextBaseline[key]) failures.push(`${key}: no longer exceeds limits; remove it from code-complexity.baseline.json`);
}

if (failures.length) {
  writeStderr(failures.join("\n"));
  process.exit(1);
}

writeStdout(
  `Complexity check passed: ${files.length} files, ${functionCount} functions,`
  + ` ${Object.keys(baseline).length} shrinking baseline entries.`
);

function calculateComplexity(root) {
  let complexity = 1;
  walk(root.body, (node) => {
    if (node !== root && FUNCTION_TYPES.has(node.type)) return false;
    if (DECISION_TYPES.has(node.type)) complexity += 1;
    if (node.type === "SwitchCase" && node.test) complexity += 1;
    if (node.type === "LogicalExpression" && ["&&", "||", "??"].includes(node.operator)) complexity += 1;
    return true;
  });
  return complexity;
}

function functionName(node) {
  if (node.id?.name) return node.id.name;
  if (node.key?.name) return node.key.name;
  if (node.parent?.type === "VariableDeclarator" && node.parent.id?.name) return node.parent.id.name;
  return "anonymous function";
}

function isModuleWrapper(node, name) {
  if (node.loc?.start?.line !== 1) return false;
  if (/^initWiki/.test(name)) return true;
  return name === "anonymous function" && node.parent?.type === "CallExpression";
}

function walk(value, visitor, parent = null) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visitor, parent);
    return;
  }
  if (typeof value.type === "string") {
    Object.defineProperty(value, "parent", { value: parent, configurable: true });
    if (visitor(value) === false) return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (["loc", "start", "end", "parent", "extra", "errors", "comments", "tokens"].includes(key)) continue;
    walk(child, visitor, value);
  }
}
