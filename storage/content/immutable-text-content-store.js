"use strict";
const path = require("node:path");
const { createHash } = require("node:crypto");
const defaultFileSystem = require("node:fs/promises");
const { readBoundedFile } = require("../../shared/bounded-file-reader.js");

function createImmutableTextContentStore({ dataDir, objectKind, fileSystem = defaultFileSystem, readBytes = readBoundedFile,
  maxContentBytes = 128 * 1024 * 1024 }) {
  if (!dataDir) throw new Error("dataDir is required");
  if (!["sources", "entries"].includes(objectKind)) throw new Error("Invalid content object kind");
  const failure = (code, message) => Object.assign(new Error(message), { code: `${objectKind === "sources" ? "SOURCE" : "ENTRY"}_CONTENT_${code}` });
  if (!Number.isSafeInteger(maxContentBytes) || maxContentBytes < 1 || maxContentBytes > 128 * 1024 * 1024) {
    throw failure("LIMIT_INVALID", "来源正文大小限额无效");
  }
  const rootDir = path.join(dataDir, "objects", objectKind);

  async function writeContent(sourceId, relativePath, content) {
    const text = String(content || "");
    const bytes = Buffer.byteLength(text);
    if (bytes > maxContentBytes) throw failure("TOO_LARGE", "来源正文超过保存限额");
    const digest = hash(text);
    const filePath = path.join(rootDir, sanitizeSegment(sourceId), `${sanitizeRelativePath(relativePath)}.sha256-${digest}`);
    const ref = toDataRelativePath(dataDir, filePath);
    await fileSystem.mkdir(path.dirname(filePath), { recursive: true });
    const temporaryDirectory = await fileSystem.mkdtemp(path.join(path.dirname(filePath), ".pending-"));
    try {
      const temporary = path.join(temporaryDirectory, "content");
      await fileSystem.writeFile(temporary, text, { flag: "wx", flush: true });
      try { await fileSystem.link(temporary, filePath); }
      catch (error) { if (error.code !== "EEXIST") throw error; }
      // Publish complete bytes without replacing an existing object; verify concurrent reuse.
      await readContent(ref);
      return { ref, bytes, sha256: digest };
    } finally { await fileSystem.rm(temporaryDirectory, { recursive: true, force: true }); }
  }

  async function readContent(ref) {
    const filePath = resolveDataRelativePath(dataDir, ref);
    const root = path.resolve(rootDir);
    if (!filePath.startsWith(`${root}${path.sep}`)) throw failure("REF_INVALID", "来源正文引用超出对象目录");
    let bytes;
    try { bytes = await readBytes(filePath, maxContentBytes); }
    catch (error) {
      if (error?.code !== "ENOENT") throw error;
      bytes = await readBytes(quarantinedPath(dataDir, ref), maxContentBytes);
    }
    const expected = path.basename(filePath).match(/\.sha256-([a-f0-9]{64})$/)?.[1];
    if (expected && hash(bytes) !== expected) throw failure("HASH_MISMATCH", "来源正文摘要不匹配");
    return bytes.toString("utf8");
  }

  return { writeContent, readContent };
}

function quarantinedPath(dataDir, ref) {
  const normalized = String(ref || "").replace(/\\/g, "/").replace(/^\/+/, "");
  return path.join(dataDir, "objects", ".retention-quarantine", normalized.slice("objects/".length));
}

function hash(value) { return createHash("sha256").update(value).digest("hex"); }

function sanitizeSegment(value) {
  const normalized = String(value || "")
    .trim()
    .replace(/[^a-zA-Z0-9_.-]/g, "_")
    .slice(0, 120);
  return !normalized || [".", ".."].includes(normalized) ? "unknown-source" : normalized;
}

function sanitizeRelativePath(value) {
  const parts = String(value || "")
    .replace(/\\/g, "/")
    .split("/")
    .filter((part) => part && part !== "." && part !== "..")
    .map((part) => part.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 120));
  return parts.length ? parts.join("/") : "content.txt";
}

function toDataRelativePath(dataDir, filePath) {
  return path.relative(dataDir, filePath).split(path.sep).join("/");
}

function resolveDataRelativePath(dataDir, ref) {
  const normalizedRef = String(ref || "").replace(/\\/g, "/").replace(/^\/+/, "");
  const filePath = path.resolve(dataDir, normalizedRef);
  const root = path.resolve(dataDir);
  if (filePath !== root && !filePath.startsWith(`${root}${path.sep}`)) {
    throw new Error("Invalid source content reference");
  }
  return filePath;
}

module.exports = { createImmutableTextContentStore };
