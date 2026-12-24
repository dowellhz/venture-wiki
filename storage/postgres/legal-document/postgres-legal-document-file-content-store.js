"use strict";

const path = require("node:path");
const { sanitizeFile, sanitizeFilename } = require("./postgres-legal-document-mappers.js");

function createPostgresLegalDocumentFileContentStore({ fileDir, storage, getFileById }) {
  async function saveOriginalFile(fileId, { filename = "uploaded-file", dataBase64 = "" } = {}) {
    const buffer = Buffer.from(String(dataBase64 || ""), "base64");
    const dir = path.join(fileDir, fileId);
    const originalPath = path.join(dir, sanitizeFilename(filename));
    await storage.ensureDir(dir);
    await storage.writeBuffer(originalPath, buffer);
    return { originalPath, size: buffer.length };
  }

  async function saveExtractedText(fileId, text = "") {
    const extractedPath = path.join(fileDir, fileId, "extracted.md");
    await storage.ensureDir(path.dirname(extractedPath));
    await storage.writeText(extractedPath, text);
    return extractedPath;
  }

  async function readFileContent(fileId) {
    const file = await getFileById(fileId);
    if (!file) return null;
    const text = file.extractedPath ? await storage.readText(file.extractedPath, "") : "";
    return { file: sanitizeFile(file), text };
  }

  async function readOriginalFile(fileId) {
    const file = await getFileById(fileId);
    if (!file?.originalPath) return null;
    const buffer = await storage.readBuffer(file.originalPath, null);
    return buffer ? { file: sanitizeFile(file), buffer, contentType: file.contentType } : null;
  }

  return { saveOriginalFile, saveExtractedText, readFileContent, readOriginalFile };
}

module.exports = { createPostgresLegalDocumentFileContentStore };
