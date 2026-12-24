"use strict";

const { Result } = require("../shared/result.js");

function createLegalFileReadService({ store, getManageableCollection } = {}) {
  async function listFiles(collectionId, context = {}) {
    const files = await store.listFiles(cleanText(collectionId), { actor: actorName(context.currentUser) });
    return files ? Result.ok({ files }) : Result.fail("法律资料库不存在或无权访问", { status: 404 });
  }

  async function getFile(fileId, context = {}) {
    const file = await readFile(fileId, context);
    return file ? Result.ok({ file }) : Result.fail("法律文件不存在或无权访问", { status: 404 });
  }

  async function deleteFile(fileId, context = {}) {
    const file = await readFile(fileId, context);
    if (!file) return Result.fail("法律文件不存在或无权访问", { status: 404 });
    if (!await getManageableCollection(file.collectionId, actorName(context.currentUser))) {
      return Result.fail("法律文件不存在或无权管理", { status: 404 });
    }
    if (!store.deleteFile) return Result.fail("当前存储不支持删除法律文件", { status: 501 });
    return Result.ok({ file: await store.deleteFile(file.id) || file });
  }

  async function getFileContent(fileId, context = {}) {
    const file = await readFile(fileId, context);
    if (!file) return Result.fail("法律文件不存在或无权访问", { status: 404 });
    const content = await store.readFileContent?.(file.id);
    const chunks = await store.listChunks?.({ fileId: file.id }) || [];
    return Result.ok({ file, text: content?.text || "", chunks });
  }

  async function getFileDisplay(fileId, context = {}) {
    const result = await getFileContent(fileId, context);
    if (!result.ok) return result;
    const originalAvailable = Boolean(result.file.originalPath);
    return Result.ok({
      file: result.file,
      display: {
        type: isPdfFile(result.file) && originalAvailable ? "pdf" : "text",
        text: result.text,
        locatorMode: result.file.locatorMode || "line-range",
        originalUrl: originalAvailable ? `/api/legal/files/${encodeURIComponent(result.file.id)}/original` : ""
      },
      chunks: result.chunks
    });
  }

  async function getOriginalFile(fileId, context = {}) {
    const file = await readFile(fileId, context);
    if (!file) return Result.fail("法律文件不存在或无权访问", { status: 404 });
    if (!file.originalPath || !store.readOriginalFile) return Result.fail("原始文件不存在", { status: 404 });
    const content = await store.readOriginalFile(file.id);
    if (!content?.buffer?.length) return Result.fail("原始文件不存在", { status: 404 });
    return Result.ok({
      file,
      buffer: content.buffer,
      contentType: file.contentType || content.contentType || "application/octet-stream",
      filename: file.filename || file.name || "legal-document"
    });
  }

  function readFile(fileId, context) {
    return store.getFile(cleanText(fileId), { actor: actorName(context.currentUser) });
  }

  return Object.freeze({ deleteFile, getFile, getFileContent, getFileDisplay, getOriginalFile, listFiles });
}

function isPdfFile(file = {}) {
  return file.contentType === "application/pdf" || /\.pdf$/i.test(file.filename || file.name || "");
}

function cleanText(value = "") {
  return String(value || "").trim();
}

function actorName(user = {}) {
  return cleanText(user.username || user.id || "anonymous");
}

module.exports = { createLegalFileReadService };
