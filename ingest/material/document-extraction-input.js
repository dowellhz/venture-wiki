"use strict";
const { createHash } = require("node:crypto");
const { createDerivedArtifactDescriptor } = require("../../shared/derived-artifact-model.js");
function documentExtractionInputRevision(payload, buffer, { pythonPath, textutilPath, ocrRevision, officePackageLimits, designVersion = "document-extraction-v1" }) {
  return createDerivedArtifactDescriptor({ artifactType: "document-extraction", transformKey: "extract-file", transformVersion: designVersion,
    sourceRevision: createHash("sha256").update(buffer).digest("hex"), dependencies: {
      filename: payload.filename, mime: payload.mime, pythonPath, textutilPath,
      ocrRevision: /\.pdf$/i.test(payload.filename || "") || /application\/pdf/i.test(payload.mime || "") ? ocrRevision : undefined,
      officePackageLimits: /\.(docx|pptx)$/i.test(payload.filename || "") || ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.presentationml.presentation"].includes(String(payload.mime || "").toLowerCase()) ? officePackageLimits : undefined,
      preservePdfPages: payload.preservePdfPages === true, preferDoclingText: payload.preferDoclingText === true,
      extractPdfFigures: payload.extractPdfFigures !== false, forceFullPageOcr: payload.forceFullPageOcr === true,
      doclingTimeoutMs: payload.doclingTimeoutMs
    } }).revision;
}
module.exports = { documentExtractionInputRevision };
