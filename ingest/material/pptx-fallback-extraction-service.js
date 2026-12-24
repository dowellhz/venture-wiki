"use strict";

const { mkdir, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { throwIfAborted } = require("../../storage/jobs/job-abort.js");
const { OFFICE_PACKAGE_DEFAULT_LIMITS } = require("../../shared/resource-limit-contracts.js");
const { Result } = require("../../shared/result.js");
const {
  decodeXmlEntities,
  unzipEntries
} = require("./office-open-xml-package.js");

async function extractPptxFallback(buffer, assetsDir, { signal, limits = OFFICE_PACKAGE_DEFAULT_LIMITS, unzip = unzipEntries, writeMedia = writePptxMedia } = {}) {
  try {
    throwIfAborted(signal);
    const entries = unzip(buffer, { limits, signal });
    const markdown = extractPptxMarkdown(entries);
    await writeMedia(entries, assetsDir, { signal });
    throwIfAborted(signal);
    if (!markdown.trim()) return Result.fail("PPTX fallback 未抽取到文本");
    return {
      ok: true,
      engine: "pptx-xml-fallback",
      markdown
    };
  } catch (error) {
    if (signal?.aborted || error.name === "AbortError") throw error;
    return Result.fail(`PPTX fallback 解析失败：${error.message}`, { code: error.code });
  }
}

function extractPptxMarkdown(entries) {
  const slidePaths = resolvePresentationSlidePaths(entries);
  const sections = slidePaths.map((slidePath, index) => {
    const slideText = extractDrawingParagraphs(readEntryText(entries, slidePath));
    const notesPath = resolveRelatedPart(entries, slidePath, "/notesSlide");
    const notesText = notesPath
      ? extractDrawingParagraphs(readEntryText(entries, notesPath))
      : [];
    const body = [];
    if (slideText.length) body.push(slideText.join("\n"));
    if (notesText.length) body.push(`### 演讲者备注\n\n${notesText.join("\n")}`);
    if (!body.length) return "";
    return `## 第 ${index + 1} 页\n\n${body.join("\n\n")}`;
  }).filter(Boolean);
  return sections.length ? `# 演示文稿\n\n${sections.join("\n\n")}` : "";
}

function resolvePresentationSlidePaths(entries) {
  const presentationXml = readEntryText(entries, "ppt/presentation.xml");
  const relationshipMap = readRelationships(entries, "ppt/_rels/presentation.xml.rels", "ppt/presentation.xml");
  const ordered = Array.from(presentationXml.matchAll(/<p:sldId\b[^>]*\br:id=(?:"([^"]+)"|'([^']+)')[^>]*\/?>/g))
    .map((match) => relationshipMap.get(match[1] || match[2]))
    .filter((value) => value && entries.has(value));
  if (ordered.length) return ordered;
  return Array.from(entries.keys())
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort(naturalPartOrder);
}

function resolveRelatedPart(entries, sourcePath, relationshipTypeSuffix) {
  const directory = path.posix.dirname(sourcePath);
  const filename = path.posix.basename(sourcePath);
  const relationshipsPath = path.posix.join(directory, "_rels", `${filename}.rels`);
  const relationshipXml = readEntryText(entries, relationshipsPath);
  for (const tag of relationshipXml.match(/<Relationship\b[^>]*\/?>/g) || []) {
    const type = readXmlAttribute(tag, "Type");
    if (!type.endsWith(relationshipTypeSuffix)) continue;
    const target = readXmlAttribute(tag, "Target");
    const resolved = resolveRelationshipTarget(sourcePath, target);
    if (entries.has(resolved)) return resolved;
  }
  return "";
}

function readRelationships(entries, relationshipsPath, sourcePath) {
  const relationships = new Map();
  const xml = readEntryText(entries, relationshipsPath);
  for (const tag of xml.match(/<Relationship\b[^>]*\/?>/g) || []) {
    const id = readXmlAttribute(tag, "Id");
    const target = readXmlAttribute(tag, "Target");
    if (id && target) relationships.set(id, resolveRelationshipTarget(sourcePath, target));
  }
  return relationships;
}

function resolveRelationshipTarget(sourcePath, target) {
  const normalizedTarget = String(target || "").replace(/^\/+/, "");
  if (!normalizedTarget) return "";
  if (String(target || "").startsWith("/")) return normalizedTarget;
  return path.posix.normalize(path.posix.join(path.posix.dirname(sourcePath), normalizedTarget));
}

function extractDrawingParagraphs(xml) {
  return Array.from(String(xml || "").matchAll(/<a:p(?:\s[^>]*)?>([\s\S]*?)<\/a:p>/g))
    .map((match) => extractDrawingParagraphText(match[1]))
    .map((value) => value.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim())
    .filter(Boolean)
    .filter((value, index, values) => index === 0 || value !== values[index - 1]);
}

function extractDrawingParagraphText(xml) {
  return String(xml || "")
    .replace(/<a:tab\/>/g, "\t")
    .replace(/<a:br\/>/g, "\n")
    .replace(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g, (_, value) => decodeXmlEntities(value))
    .replace(/<[^>]+>/g, "");
}

async function writePptxMedia(entries, assetsDir, { signal } = {}) {
  throwIfAborted(signal);
  const media = Array.from(entries.entries()).filter(([name]) => (
    name.startsWith("ppt/media/") && isSupportedImage(name)
  ));
  if (!media.length) return;
  await mkdir(assetsDir, { recursive: true });
  for (const [name, content] of media) {
    throwIfAborted(signal);
    await writeFile(path.join(assetsDir, path.basename(name)), content, { signal });
  }
}

function readEntryText(entries, name) {
  return entries.get(name)?.toString("utf8") || "";
}

function readXmlAttribute(tag, name) {
  const match = String(tag || "").match(new RegExp(`\\b${name}=(?:\"([^\"]*)\"|'([^']*)')`));
  return decodeXmlEntities(match?.[1] || match?.[2] || "");
}

function naturalPartOrder(left, right) {
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" });
}

function isSupportedImage(name) {
  return /\.(?:png|jpe?g|gif|webp|svg)$/i.test(name);
}

module.exports = {
  extractDrawingParagraphs,
  extractPptxFallback,
  extractPptxMarkdown,
  resolvePresentationSlidePaths
};
