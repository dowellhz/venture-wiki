"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { documentExtractionInputRevision: revision } = require("../ingest/material/document-extraction-input.js");
test("document extraction input binds bytes and parser choices, not staging location", () => {
  const config = { pythonPath: "/python", textutilPath: "/textutil" }, payload = { filename: "a.pdf", mime: "application/pdf", stagedPath: "/a" };
  const initial = revision(payload, Buffer.from("body"), config);
  assert.equal(revision({ ...payload, stagedPath: "/b" }, Buffer.from("body"), config), initial);
  assert.notEqual(revision(payload, Buffer.from("edit"), config), initial);
  assert.notEqual(revision(payload, Buffer.from("body"), { ...config, ocrRevision: "changed" }), initial);
  assert.notEqual(revision({ ...payload, forceFullPageOcr: true }, Buffer.from("body"), config), initial);
  assert.notEqual(revision(payload, Buffer.from("body"), { ...config, designVersion: "v2" }), initial);
});
test("extraction service rejects changed bytes before parsing and accepts the confirmed revision", async () => {
  const { createDocumentExtractionService } = require("../ingest/material/document-extraction-service.js");
  const service = createDocumentExtractionService({ pythonPath: "/python", textutilPath: "/textutil", doclingLoader: {}, pdfOcrExtractor: {} });
  const payload = { filename: "report.txt", dataBase64: Buffer.from("body").toString("base64"), stagedPath: "/unused-staged-path" };
  const described = await service.describeInput(payload);
  assert.equal(described.ok, true);
  const changed = await service.extractFile({ ...payload, dataBase64: Buffer.from("changed").toString("base64"), expectedInputRevision: described.inputRevision });
  assert.equal(changed.code, "DOCUMENT_EXTRACTION_INPUT_CHANGED");
  assert.equal((await service.extractFile({ ...payload, expectedInputRevision: described.inputRevision })).ok, true);
});

test("Office extraction input binds package limits without invalidating plain text", () => {
  const config = { pythonPath: "/python", textutilPath: "/textutil", officePackageLimits: { entries: 1 } };
  const changed = { ...config, officePackageLimits: { entries: 2 } };
  for (const filename of ["file.docx", "file.pptx"]) {
    assert.notEqual(revision({filename}, Buffer.from("body"), config), revision({filename}, Buffer.from("body"), changed));
  }
  assert.equal(revision({filename: "file.txt"}, Buffer.from("body"), config), revision({filename: "file.txt"}, Buffer.from("body"), changed));
});


test("Office package limits do not invalidate Excel-only parsing", () => {
  const config = { officePackageLimits: { entries: 1 } }, changed = { officePackageLimits: { entries: 2 } };
  const payload = { filename: "report.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
  assert.equal(revision(payload, Buffer.from("body"), config), revision(payload, Buffer.from("body"), changed));
  for (const mime of ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.presentationml.presentation"]) {
    assert.notEqual(revision({mime}, Buffer.from("body"), config), revision({mime}, Buffer.from("body"), changed));
  }
});
