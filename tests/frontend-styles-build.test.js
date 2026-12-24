const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { FRONTEND_STYLE_SOURCES } = require("../frontend/styles/manifest.js");

test("frontend styles are assembled from domain source modules", () => {
  const rootDir = path.resolve(__dirname, "..");
  const styles = fs.readFileSync(path.join(rootDir, "styles.css"), "utf8");

  assert.deepEqual(FRONTEND_STYLE_SOURCES, [
    "frontend/styles/base/base-01.css",
    "frontend/styles/base/base-02.css",
    "frontend/styles/base/base-03.css",
    "frontend/styles/base/base-04.css",
    "frontend/styles/base/base-05.css",
    "frontend/styles/base/base-06.css",
    "frontend/styles/base/base-07.css",
    "frontend/styles/base/base-08.css",
    "frontend/styles/base/base-09.css",
    "frontend/styles/base/base-10.css",
    "frontend/styles/base/base-11.css",
    "frontend/styles/base/base-12.css",
    "frontend/styles/typography-modes.css",
    "frontend/styles/base/base-13.css",
    "frontend/styles/base/base-14.css",
    "frontend/styles/base/base-15.css",
    "frontend/styles/base/base-16.css",
    "frontend/styles/base/base-17.css",
    "frontend/styles/base/base-18.css",
    "frontend/styles/base/base-19.css",
    "frontend/styles/base/base-20.css",
    "frontend/styles/base/base-21.css",
    "frontend/styles/base/base-22.css",
    "frontend/styles/base/base-23.css",
      "frontend/styles/base/base-24.css",
      "frontend/styles/base/base-25.css",
    "frontend/styles/operation-console.css",
    "frontend/styles/chromium-search-settings.css",
    "frontend/styles/legal-document-layout.css",
    "frontend/styles/legal-document-qa.css",
    "frontend/styles/review-inbox.css",
    "frontend/styles/review-task.css",
    "frontend/styles/source-processing-trace.css",
    "frontend/styles/directory.css",
    "frontend/styles/directory-ingest-status.css",
    "frontend/styles/entry-content-charts.css",
    "frontend/styles/report-markdown.css",
    "frontend/styles/math.css",
    "frontend/styles/paper-analysis.css"
  ]);
  for (const source of FRONTEND_STYLE_SOURCES) {
    assert.match(styles, new RegExp(escapeRegExp(`/* ${source} */`)));
  }
  assert.match(styles, /\.markdown-math-block/);
  assert.match(styles, /\.legal-document-layout/);
  assert.match(styles, /\.directory-card/);
  assert.match(styles, /\.directory-job-status-menu/);
  assert.match(styles, /\.entry-content-chart/);
  assert.match(styles, /\.research-report-trace/);
});

test("legal document styles live in focused source modules", () => {
  const rootDir = path.resolve(__dirname, "..");
  const base = FRONTEND_STYLE_SOURCES
    .filter((source) => source.startsWith("frontend/styles/base/"))
    .map((source) => fs.readFileSync(path.join(rootDir, source), "utf8"))
    .join("\n");
  const layout = fs.readFileSync(path.join(rootDir, "frontend", "styles", "legal-document-layout.css"), "utf8");
  const qa = fs.readFileSync(path.join(rootDir, "frontend", "styles", "legal-document-qa.css"), "utf8");

  assert.match(layout, /\.legal-document-layout/);
  assert.match(layout, /\.legal-question-form/);
  assert.match(qa, /\.legal-current-answer/);
  assert.match(qa, /\.legal-message-content/);
  assert.doesNotMatch(base, /^\.legal-document-layout\s*\{/m);
});

test("legal text preview scrolls vertically inside the reader", () => {
  const rootDir = path.resolve(__dirname, "..");
  const layout = fs.readFileSync(path.join(rootDir, "frontend", "styles", "legal-document-layout.css"), "utf8");

  assert.match(layout, /\.legal-reader pre\s*\{[^}]*overflow: hidden auto;[^}]*overscroll-behavior: contain;/s);
  assert.doesNotMatch(layout, /\.legal-reader pre\s*\{[^}]*overflow: auto hidden;/s);
});

test("portrait sidebar centers overseas and legal navigation with wiki types", () => {
  const rootDir = path.resolve(__dirname, "..");
  const responsive = fs.readFileSync(path.join(rootDir, "frontend", "styles", "base", "base-21.css"), "utf8");

  assert.match(responsive, /\.filter-chip,\s*\.directory-nav-item,\s*\.nav-legal \.nav-item/);
  assert.match(responsive, /\.filter-chip,\s*\.directory-nav-item,\s*\.nav-legal \.nav-item\s*\{\s*grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(responsive, /\.filter-list,\s*\.nav-legal,\s*\.nav-secondary\s*\{\s*justify-items: center;/);
  assert.doesNotMatch(responsive, /\.nav-us/);
});

test("primary sidebar directory labels use one font treatment", () => {
  const rootDir = path.resolve(__dirname, "..");
  const sidebarStyles = fs.readFileSync(path.join(rootDir, "frontend", "styles", "base", "base-03.css"), "utf8");

  assert.match(sidebarStyles, /\.nav-primary \.filter-chip,\s*\.nav-primary \.directory-nav-item,\s*\.nav-primary \.nav-legal \.nav-item\s*\{[^}]*font-family: var\(--font-sans\);[^}]*font-size: 16px;[^}]*font-weight: var\(--font-weight-semibold\);/s);
});

test("industry content cards keep space before the entry list", () => {
  const rootDir = path.resolve(__dirname, "..");
  const directoryStyles = fs.readFileSync(path.join(rootDir, "frontend", "styles", "base", "base-07.css"), "utf8");

  assert.match(directoryStyles, /\.industry-content-type-grid\s*\{\s*margin-bottom: 24px;/);
});

test("industry content cards keep space before the entry list", () => {
  const rootDir = path.resolve(__dirname, "..");
  const directoryStyles = fs.readFileSync(path.join(rootDir, "frontend", "styles", "base", "base-07.css"), "utf8");

  assert.match(directoryStyles, /\.industry-content-type-grid\s*\{\s*margin-bottom: 24px;/);
});

test("frontend style source modules stay below the 500 line boundary", () => {
  const rootDir = path.resolve(__dirname, "..");

  for (const source of FRONTEND_STYLE_SOURCES) {
    const text = fs.readFileSync(path.join(rootDir, source), "utf8");
    const lineCount = text.split(/\n/).length;
    assert.ok(lineCount <= 500, `${source} has ${lineCount} lines`);
  }
});

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
