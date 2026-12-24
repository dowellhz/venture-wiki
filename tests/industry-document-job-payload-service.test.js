"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createIndustryDocumentJobPayloadService
} = require("../shared/industry-document-job-payload-service.js");
const PDF = Buffer.from("%PDF-1.7\nMomenta");

test("industry document payload service archives PDF and removes inline base64", async () => {
  const buffer = PDF;
  const archived = [];
  const service = createIndustryDocumentJobPayloadService({
    archivePdf: async (input) => {
      archived.push(input);
      return { path: "/data/prospectus/momenta.pdf", pdfRef: "/data/prospectus/momenta.pdf" };
    }
  });

  const result = await service.prepare({
    filename: "momenta.pdf",
    dataBase64: buffer.toString("base64"),
    background: true
  });

  assert.equal(result.ok, true);
  assert.equal(result.payload.dataBase64, "");
  assert.equal(result.payload.sourceType, "upload");
  assert.equal(result.payload.stagedPath, "/data/prospectus/momenta.pdf");
  assert.equal(result.payload.pdfRef, "/data/prospectus/momenta.pdf");
  assert.equal(result.payload.size, buffer.length);
  assert.match(result.payload.contentSha256, /^[a-f0-9]{64}$/u);
  assert.deepEqual(archived[0].buffer, buffer);
});

test("industry document payload service returns a Result when staging fails", async () => {
  const service = createIndustryDocumentJobPayloadService({
    archivePdf: async () => {
      throw new Error("disk unavailable");
    }
  });

  const result = await service.prepare({
    filename: "filing.pdf",
    dataBase64: PDF.toString("base64")
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, "disk unavailable");
});

test("industry document payload service preserves legacy references without rewriting", async () => {
  const service = createIndustryDocumentJobPayloadService({
    archivePdf: async () => {
      throw new Error("archive should not run");
    }
  });
  const payload = { filename: "paper.pdf", stagedPath: "/data/paper.pdf", dataBase64: "" };
  const result = await service.prepare(payload);
  assert.equal(result.ok, true);
  assert.deepEqual(result.payload, payload);
});
