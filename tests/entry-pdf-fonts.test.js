"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const {
  FONT_FILES,
  PDF_FONT_NAMES,
  resolveFontCandidates,
  registerCjkFonts,
  setPdfFont,
  __private
} = require("../report/entry-pdf-fonts.js");

test("entry PDF fonts resolve one deterministic bundled family", () => {
  const fontDir = "/app/assets/fonts";
  const candidates = resolveFontCandidates({
    fontDir,
    existsSync: () => true
  });

  assert.deepEqual(candidates, [{
    regular: path.join(fontDir, FONT_FILES.sans),
    bold: path.join(fontDir, FONT_FILES.sansBold),
    serif: path.join(fontDir, FONT_FILES.serif)
  }]);
});

test("entry PDF fonts reject an incomplete bundle instead of using host fallbacks", () => {
  const missingBold = resolveFontCandidates({
    fontDir: "/app/assets/fonts",
    existsSync: (fontPath) => !fontPath.endsWith(FONT_FILES.sansBold)
  });

  assert.deepEqual(missingBold, []);
  assert.throws(
    () => __private.validateFontConfig({ regular: "sans.otf", serif: "serif.otf" }),
    /思源黑体 Bold/
  );
});

test("entry PDF fonts register explicit sans and serif roles", () => {
  const registered = [];
  const selected = [];
  const doc = {
    registerFont(name, fontPath) {
      registered.push([name, fontPath]);
    },
    font(name) {
      selected.push(name);
      return this;
    }
  };
  const config = {
    regular: "/fonts/sans-regular.otf",
    bold: "/fonts/sans-bold.otf",
    serif: "/fonts/serif-regular.otf"
  };

  registerCjkFonts(doc, config);
  setPdfFont(doc, { role: "body" });
  setPdfFont(doc, { role: "sans" });
  setPdfFont(doc, { bold: true });

  assert.deepEqual(registered, [
    [PDF_FONT_NAMES.sans, config.regular],
    [PDF_FONT_NAMES.sansBold, config.bold],
    [PDF_FONT_NAMES.serif, config.serif]
  ]);
  assert.deepEqual(selected, [
    PDF_FONT_NAMES.serif,
    PDF_FONT_NAMES.sans,
    PDF_FONT_NAMES.sansBold
  ]);
});
