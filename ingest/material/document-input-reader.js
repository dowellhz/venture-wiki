"use strict";
const { Result } = require("../../shared/result.js");
const { readBoundedFile } = require("../../shared/bounded-file-reader.js");
const {
  DOCUMENT_INPUT_DEFAULT_MAX_BYTES,
  normalizeDocumentInputMaxBytes
} = require("../../shared/resource-limit-contracts.js");
const { throwIfAborted } = require("../../storage/jobs/job-abort.js");

function createDocumentInputReader({ maxBytes = DOCUMENT_INPUT_DEFAULT_MAX_BYTES, readBytes = readBoundedFile,
  decodeBase64 = value => Buffer.from(value, "base64") } = {}) {
  normalizeDocumentInputMaxBytes(maxBytes);
  return async payload => {
    try {
      throwIfAborted(payload.signal);
      const encoded = String(payload.dataBase64 || "");
      if (encoded.length > Math.max(1024, Math.ceil(maxBytes / 3) * 8)) throw tooLarge();
      const normalized = encoded.replace(/\s/g, "");
      if (Buffer.byteLength(normalized, "base64") > maxBytes) throw tooLarge();
      const inline = normalized ? decodeBase64(normalized) : Buffer.alloc(0);
      if (inline.length > maxBytes) throw tooLarge();
      throwIfAborted(payload.signal);
      const buffer = inline.length || !payload.stagedPath ? inline
        : await readBytes(payload.stagedPath, maxBytes, { signal: payload.signal });
      throwIfAborted(payload.signal);
      if (!Buffer.isBuffer(buffer)) throw new TypeError("Document input reader must return bytes");
      if (buffer.length > maxBytes) throw tooLarge();
      return Result.ok({ buffer });
    } catch (error) {
      if (payload.signal?.aborted || error.name === "AbortError") throw error;
      const tooBig = error.code === "DOCUMENT_INPUT_TOO_LARGE" || error.code === "FILE_READ_LIMIT_EXCEEDED";
      return Result.fail(`文件读取失败：${error.message}`, {
        code: tooBig ? "DOCUMENT_INPUT_TOO_LARGE" : error.code || "DOCUMENT_EXTRACTION_INPUT_UNAVAILABLE",
        retryable: !tooBig && error.code === "FILE_READ_CHANGED"
      });
    }
  };
}
function tooLarge() { return Object.assign(new Error("文件输入超过解析大小限制"), { code: "DOCUMENT_INPUT_TOO_LARGE" }); }
module.exports = { createDocumentInputReader };
