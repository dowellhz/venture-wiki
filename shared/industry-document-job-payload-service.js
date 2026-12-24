"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("./result.js");
const { validatePdfBuffer } = require("./pdf-buffer-validator.js");

function createIndustryDocumentJobPayloadService({
  archivePdf,
  maxBytes
} = {}) {
  async function prepare(payload = {}) {
    const dataBase64 = String(payload.dataBase64 || "");
    if (!dataBase64) return Result.ok({ payload: { ...payload } });
    if (typeof archivePdf !== "function") return Result.fail("行业文档 PDF 归档服务未配置");
    const buffer = Buffer.from(dataBase64, "base64");
    const validation = validatePdfBuffer(buffer, { maxBytes });
    if (!validation.ok) return validation;
    let archived;
    try {
      archived = await archivePdf({
        buffer,
        filename: payload.filename || "document.pdf",
        sourceType: "upload",
        originalUrl: payload.url || ""
      });
    } catch (error) {
      return Result.fail(error);
    }
    const stagedPath = String(archived?.stagedPath || archived?.pdfRef || archived?.path || "");
    if (!stagedPath) return Result.fail("行业文档 PDF 归档未返回文件引用");
    return Result.ok({
      payload: {
        ...payload,
        dataBase64: "",
        sourceType: "upload",
        stagedPath,
        pdfRef: String(archived?.pdfRef || archived?.path || stagedPath),
        size: Number(payload.size || buffer.length),
        contentSha256: createHash("sha256").update(buffer).digest("hex")
      }
    });
  }

  return { prepare };
}

module.exports = { createIndustryDocumentJobPayloadService };
