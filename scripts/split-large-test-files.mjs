#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { parse } from "acorn";

const repoRoot = path.resolve(import.meta.dirname, "..");
const maxLines = Number(process.argv[2] || 500);
const targetLines = Math.min(maxLines, 470);
const maxSupportLines = 80;
const testDir = path.join(repoRoot, "tests");
const splitLintDirective = "/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */";
const legacySplitLintDirective = "/* eslint-disable no-unused-vars -- split scenario files intentionally share a stable fixture preamble */";
annotateExistingSplitFiles();
const files = fs.readdirSync(testDir)
  .filter((name) => name.endsWith(".test.js") && !/-part\d+\.test\.js$/u.test(name))
  .map((name) => path.join(testDir, name))
  .filter((file) => countLines(fs.readFileSync(file, "utf8")) > maxLines);

for (const file of files) splitTestFile(file);

function splitTestFile(file) {
  const source = fs.readFileSync(file, "utf8");
  const program = parse(source, { ecmaVersion: "latest", sourceType: "script", allowHashBang: true });
  const registrations = program.body.filter(isTestRegistration);
  const support = program.body.filter((node) => !isTestRegistration(node));
  if (registrations.length < 2) {
    throw new Error(`${path.relative(repoRoot, file)} cannot be split: fewer than two top-level test registrations`);
  }
  const supportText = support.map((node) => source.slice(node.start, node.end)).join("\n\n");
  const blocks = registrations.map((node) => source.slice(node.start, node.end));
  const supportLines = countLines(supportText) + 2;
  if (supportLines > maxSupportLines) {
    throw new Error(
      `${path.relative(repoRoot, file)} has ${supportLines} shared support lines; `
      + `extract fixtures into tests/helpers before splitting (limit ${maxSupportLines})`
    );
  }
  let partCount = 2;
  let parts;
  do {
    parts = distribute(blocks, partCount, supportLines);
    partCount += 1;
    if (partCount > registrations.length + 1) {
      throw new Error(`${path.relative(repoRoot, file)} cannot fit under ${maxLines} lines`);
    }
  } while (parts.some((part) => supportLines + part.lines > targetLines));

  const parsed = path.parse(file);
  parts.forEach((part, index) => {
    const target = index === 0
      ? file
      : path.join(parsed.dir, `${parsed.name.replace(/\.test$/u, "")}-part${index + 1}.test.js`);
    const orderedBlocks = part.items.sort((left, right) => left.index - right.index).map((item) => item.text);
    fs.writeFileSync(target, `${splitLintDirective}\n${supportText}\n\n${orderedBlocks.join("\n\n")}\n`);
  });
}

function annotateExistingSplitFiles() {
  const partFiles = fs.readdirSync(testDir).filter((name) => /-part\d+\.test\.js$/u.test(name));
  const targets = new Set(partFiles);
  for (const partFile of partFiles) {
    targets.add(partFile.replace(/-part\d+(\.test\.js)$/u, "$1"));
  }
  for (const name of targets) {
    const file = path.join(testDir, name);
    let fd;
    try {
      fd = fs.openSync(file, fs.constants.O_RDWR | fs.constants.O_NOFOLLOW);
      const source = fs.readFileSync(fd, "utf8");
      if (source.startsWith(splitLintDirective)) continue;
      const updated = source.startsWith(legacySplitLintDirective)
        ? splitLintDirective + source.slice(legacySplitLintDirective.length) : splitLintDirective + "\n" + source;
      const bytes = Buffer.from(updated);
      let offset = 0;
      while (offset < bytes.length) offset += fs.writeSync(fd, bytes, offset, bytes.length - offset, offset);
      fs.ftruncateSync(fd, bytes.length);
    } catch (error) {
      if (error.code !== "ENOENT" || fd !== undefined) throw error;
    } finally {
      if (fd !== undefined) fs.closeSync(fd);
    }
  }
}

function distribute(blocks, partCount, supportLines) {
  const parts = Array.from({ length: partCount }, () => ({ lines: 0, items: [] }));
  blocks.map((text, index) => ({ text, index, lines: countLines(text) + 1 }))
    .sort((left, right) => right.lines - left.lines)
    .forEach((item) => {
      const target = parts.reduce((best, part) => (
        supportLines + part.lines < supportLines + best.lines ? part : best
      ), parts[0]);
      target.items.push(item);
      target.lines += item.lines;
    });
  return parts;
}

function isTestRegistration(node) {
  if (node.type !== "ExpressionStatement" || node.expression?.type !== "CallExpression") return false;
  const callee = node.expression.callee;
  if (callee.type === "Identifier") return callee.name === "test" || callee.name === "describe";
  return callee.type === "MemberExpression"
    && callee.object?.type === "Identifier"
    && (callee.object.name === "test" || callee.object.name === "describe");
}

function countLines(value) {
  return String(value || "").split(/\r?\n/u).length;
}
