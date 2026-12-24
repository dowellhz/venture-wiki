"use strict";

const path = require("node:path");

const CURRENT_STATUSES = new Set([
  "Draft",
  "InProgress",
  "Reference",
  "Superseded",
]);

function readFrontMatterStatus(content) {
  if (!content.startsWith("---\n")) {
    return "";
  }
  const end = content.indexOf("\n---", 4);
  if (end < 0) {
    return "";
  }
  const match = content.slice(4, end).match(/^Status:\s*(\S+)\s*$/m);
  return match?.[1] || "";
}

function extractMarkdownLinks(content) {
  const links = [];
  const pattern = /!?\[[^\]]*]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
  for (const match of content.matchAll(pattern)) {
    if (!match[0].startsWith("!")) {
      links.push(match[1].replace(/^<|>$/g, ""));
    }
  }
  return links;
}

function resolveLocalLink(sourcePath, href) {
  if (
    !href
    || href.startsWith("#")
    || /^[a-z][a-z\d+.-]*:/i.test(href)
    || href.startsWith("//")
  ) {
    return "";
  }
  const cleanHref = decodeURIComponent(href.split("#", 1)[0].split("?", 1)[0]);
  return path.posix.normalize(path.posix.join(path.posix.dirname(sourcePath), cleanHref));
}

function extractHeadingSection(content, heading) {
  const marker = `## ${heading}`;
  const start = content.indexOf(marker);
  if (start < 0) return "";
  const bodyStart = content.indexOf("\n", start + marker.length);
  if (bodyStart < 0) return "";
  const nextHeading = content.indexOf("\n## ", bodyStart + 1);
  return content.slice(bodyStart + 1, nextHeading < 0 ? content.length : nextHeading);
}

function auditEwipStatusIndex(documents) {
  const indexPath = "docs/ewip/README.md";
  const index = documents.get(indexPath);
  if (!index) return [];
  const errors = [];
  const statusSectionTargets = new Set();
  const sections = new Map([
    ["正在推进", new Set(["InProgress"])],
    ["草案", new Set(["Draft"])],
    ["已实施或当前参考", new Set(["Reference"])],
  ]);
  for (const [heading, allowedStatuses] of sections) {
    const section = extractHeadingSection(index, heading);
    for (const href of extractMarkdownLinks(section)) {
      const targetPath = resolveLocalLink(indexPath, href);
      const target = documents.get(targetPath);
      if (!target) continue;
      statusSectionTargets.add(targetPath);
      const status = readFrontMatterStatus(target);
      if (!allowedStatuses.has(status)) {
        errors.push(
          `${indexPath}: “${heading}”中的 ${path.posix.basename(targetPath)} `
          + `状态为 ${status || "Missing"}，应为 ${[...allowedStatuses].join("/")}`,
        );
      }
    }
  }
  for (const [documentPath, content] of documents) {
    if (
      !documentPath.startsWith("docs/ewip/")
      || documentPath === indexPath
      || ["ewip-0-ewip.md", "ewip-template.md"].includes(path.posix.basename(documentPath))
    ) {
      continue;
    }
    const status = readFrontMatterStatus(content);
    if (["Draft", "InProgress", "Reference"].includes(status) && !statusSectionTargets.has(documentPath)) {
      errors.push(`${indexPath}: ${path.posix.basename(documentPath)} 未列入对应状态分组`);
    }
  }
  return errors;
}

function auditDocs({ documents, pathExists }) {
  const errors = [];
  const indexedDocuments = new Set();

  for (const [sourcePath, content] of documents) {
    for (const href of extractMarkdownLinks(content)) {
      const targetPath = resolveLocalLink(sourcePath, href);
      if (!targetPath) {
        continue;
      }
      if (!pathExists(targetPath)) {
        errors.push(`${sourcePath}: 本地链接不存在：${href}`);
      }
      if (path.posix.basename(sourcePath) === "README.md" && targetPath.endsWith(".md")) {
        indexedDocuments.add(targetPath);
      }
    }
  }

  for (const [documentPath, content] of documents) {
    if (documentPath.startsWith("docs/archive/")) {
      continue;
    }
    const status = readFrontMatterStatus(content);
    if (!status) {
      errors.push(`${documentPath}: 缺少 front matter Status`);
    } else if (!CURRENT_STATUSES.has(status)) {
      errors.push(`${documentPath}: 非法现行状态 ${status}`);
    }
    if (
      path.posix.basename(documentPath) !== "README.md"
      && !indexedDocuments.has(documentPath)
    ) {
      errors.push(`${documentPath}: 未被 docs 目录中的 README.md 索引`);
    }
  }

  errors.push(...auditEwipStatusIndex(documents));
  return errors;
}

module.exports = {
  CURRENT_STATUSES,
  auditDocs,
  auditEwipStatusIndex,
  extractHeadingSection,
  extractMarkdownLinks,
  readFrontMatterStatus,
  resolveLocalLink,
};
