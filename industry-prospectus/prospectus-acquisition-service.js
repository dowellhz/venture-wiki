"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { createPaperAcquisitionService } = require("../industry-paper/paper-acquisition-service.js");
const { hashDocumentValue, singleLine } = require("../shared/document-analysis-utils.js");

function createProspectusAcquisitionService(options = {}) {
  const base = createPaperAcquisitionService({
    ...options,
    storePdf: options.storePdf || defaultStoreProspectusPdf,
    preferCurlForArxiv: false
  });
  async function acquire(input = {}, context = {}) {
    const result = await base.acquire({ ...input, filename: input.filename || "prospectus.pdf" }, context);
    if (result?.ok === false) return { ...result, error: String(result.error || "").replace(/论文/g, "招股书") };
    return result;
  }
  return { acquire };
}

async function defaultStoreProspectusPdf({ buffer, filename }) {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const dir = path.join(process.cwd(), "data", "industry-prospectuses", date);
  await fs.mkdir(dir, { recursive: true });
  const safe = path.basename(singleLine(filename || "prospectus.pdf")).replace(/[\/\\:*?"<>|]/g, "_") || "prospectus.pdf";
  const filePath = path.join(dir, `${Date.now()}-${hashDocumentValue(buffer, "pdf").replace(/^pdf_/, "")}-${safe}`);
  await fs.writeFile(filePath, buffer);
  return { path: filePath, pdfRef: filePath, stagedPath: filePath };
}

module.exports = {
  createProspectusAcquisitionService,
  defaultStoreProspectusPdf
};
