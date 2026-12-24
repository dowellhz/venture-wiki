"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { FRONTEND_STYLE_SOURCES } = require("../frontend/styles/manifest.js");

const rootDir = path.resolve(__dirname, "..");

function readTypographySources() {
  return FRONTEND_STYLE_SOURCES
    .map((source) => fs.readFileSync(path.join(rootDir, source), "utf8"))
    .join("\n");
}

test("frontend typography uses an explicit cross-platform Chinese system stack", () => {
  const styles = readTypographySources();
  const base = fs.readFileSync(path.join(rootDir, "frontend/styles/base/base-01.css"), "utf8");
  const graph = fs.readFileSync(path.join(rootDir, "frontend/research-graph-canvas.js"), "utf8");

  assert.match(base, /--font-sans:[^;]*"PingFang SC"[^;]*"Microsoft YaHei"[^;]*"Noto Sans CJK SC"/);
  assert.match(base, /--font-editorial:[^;]*Georgia[^;]*"Songti SC"[^;]*"Noto Serif CJK SC"/);
  assert.match(base, /body\s*\{[^}]*font-family: var\(--font-sans\);[^}]*font-synthesis: none;/s);
  assert.doesNotMatch(styles, /\bInter\b/);
  assert.doesNotMatch(graph, /\bInter\b/);
});

test("frontend typography separates interface and editorial hierarchy", () => {
  const navigation = fs.readFileSync(path.join(rootDir, "frontend/styles/base/base-02.css"), "utf8");
  const article = fs.readFileSync(path.join(rootDir, "frontend/styles/base/base-07.css"), "utf8");
  const report = fs.readFileSync(path.join(rootDir, "frontend/styles/base/base-10.css"), "utf8");
  const modes = fs.readFileSync(path.join(rootDir, "frontend/styles/typography-modes.css"), "utf8");

  assert.match(navigation, /\.nav-item\s*\{[^}]*font-weight: var\(--font-weight-regular\);/s);
  assert.match(navigation, /\.nav-item\.active,[^{]*\{[^}]*font-weight: var\(--font-weight-medium\);/s);
  assert.match(article, /\.article-title h2\s*\{[^}]*font-family: var\(--font-sans\);/s);
  assert.match(modes, /\.entry-type-company \.article-title h2,[^{]*\.entry-type-person \.article-title h2\s*\{[^}]*font-family: var\(--font-sans\);/s);
  assert.match(modes, /\.research-report-article \.article-title h2\s*\{[^}]*font-family: var\(--font-editorial\);/s);
  assert.match(report, /\.research-report-markdown h1,[^{]*\.research-report-markdown h2\s*\{[^}]*font-family: var\(--font-editorial\);/s);
  assert.match(report, /\.research-report-markdown > p,[^{]*\{[^}]*max-width: var\(--report-prose-width\);/s);
  assert.match(report, /\.entry-type-weekly \.research-report-markdown h1\s*\{[^}]*font-size: 24px !important;/s);
  assert.match(report, /\.entry-type-weekly \.research-report-markdown h2\s*\{[^}]*font-size: 20px !important;/s);
  assert.match(modes, /\.entry-type-company \.rich-text > p,[^{]*\{[^}]*max-width: var\(--profile-prose-width\);/s);
  assert.doesNotMatch(modes, /\.directory-article[^\n{]*\{/);
});

test("frontend typography only requests supported interface font weights", () => {
  const styles = readTypographySources();
  const numericWeights = [...styles.matchAll(/font-weight:\s*(\d+)/g)].map((match) => Number(match[1]));

  assert.deepEqual(numericWeights, []);
  assert.match(styles, /--font-weight-regular: 400;/);
  assert.match(styles, /--font-weight-medium: 500;/);
  assert.match(styles, /--font-weight-semibold: 600;/);
  assert.match(styles, /--font-weight-bold: 700;/);
  assert.match(styles, /font-weight: var\(--font-weight-semibold\)/);
});

test("frontend screen typography does not use eleven-pixel text", () => {
  const styles = readTypographySources();

  assert.doesNotMatch(styles, /font-size:\s*11(?:\.5)?px/);
  assert.match(styles, /\.legal-reader pre\s*\{[^}]*font-size: 14px;[^}]*line-height: 1\.7;/s);
});
