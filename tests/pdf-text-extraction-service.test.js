"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { createPdfParseLoadParameters } = require("../ingest/material/pdf-text-extraction-service.js");

test("PDF.js text extraction loads bundled CMaps and standard fonts", () => {
  const buffer = Buffer.from("pdf");
  const calls = [];
  const options = createPdfParseLoadParameters(buffer, {
    resolveAssetDirectory(directory) {
      calls.push(directory);
      return `${path.sep}runtime${path.sep}${directory}${path.sep}`;
    }
  });

  assert.equal(options.data, buffer);
  assert.deepEqual(calls, ["cmaps", "standard_fonts"]);
  assert.equal(options.cMapUrl, `${path.sep}runtime${path.sep}cmaps${path.sep}`);
  assert.equal(options.cMapPacked, true);
  assert.equal(options.standardFontDataUrl, `${path.sep}runtime${path.sep}standard_fonts${path.sep}`);
  assert.equal(options.useSystemFonts, true);
});
