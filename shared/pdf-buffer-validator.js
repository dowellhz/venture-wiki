"use strict";

const { Result } = require("./result.js");

const DEFAULT_PDF_MAX_BYTES = 30 * 1024 * 1024;

function validatePdfBuffer(buffer, { maxBytes = DEFAULT_PDF_MAX_BYTES } = {}) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) return Result.fail("PDF 文件内容为空", {
    code: "PDF_CONTENT_EMPTY",
    retryable: false
  });
  if (buffer.length > maxBytes) return Result.fail("PDF 文件过大", {
    code: "PDF_SIZE_LIMIT_EXCEEDED",
    retryable: false
  });
  if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-") return Result.fail("文件不是有效 PDF", {
    code: "PDF_SIGNATURE_INVALID",
    retryable: false
  });
  return Result.ok({ size: buffer.length });
}

module.exports = { DEFAULT_PDF_MAX_BYTES, validatePdfBuffer };
