"use strict";

const fs = require("node:fs");
const path = require("node:path");

const FONT_ASSET_DIR = path.resolve(__dirname, "..", "assets", "fonts");
const FONT_FILES = Object.freeze({
  sans: "SourceHanSansSC-Regular.otf",
  sansBold: "SourceHanSansSC-Bold.otf",
  serif: "SourceHanSerifSC-Regular.otf"
});
const PDF_FONT_NAMES = Object.freeze({
  sans: "CJK",
  sansBold: "CJK-Bold",
  serif: "CJK-Serif"
});
const FONT_ERROR_MESSAGE = [
  "PDF 固定中文字体缺失或损坏。",
  "请确认 assets/fonts/ 中包含思源黑体 Regular/Bold 和思源宋体 Regular；",
  "系统不会退回 Helvetica、Arial Unicode 或文泉驿生成可能乱码的 PDF。"
].join("");

function resolveFontCandidates(options = {}) {
  const fontConfig = resolveBundledFontConfig(options);
  return fontConfig ? [fontConfig] : [];
}

function resolveBundledFontConfig({
  fontDir = FONT_ASSET_DIR,
  existsSync = fs.existsSync
} = {}) {
  const fontConfig = {
    regular: path.join(fontDir, FONT_FILES.sans),
    bold: path.join(fontDir, FONT_FILES.sansBold),
    serif: path.join(fontDir, FONT_FILES.serif)
  };
  return Object.values(fontConfig).every((fontPath) => existsSync(fontPath))
    ? fontConfig
    : null;
}

function registerCjkFonts(doc, fontConfig) {
  validateFontConfig(fontConfig);
  doc.registerFont(PDF_FONT_NAMES.sans, fontConfig.regular);
  doc.registerFont(PDF_FONT_NAMES.sansBold, fontConfig.bold);
  doc.registerFont(PDF_FONT_NAMES.serif, fontConfig.serif);
}

function setPdfFont(doc, { role = "body", bold = false } = {}) {
  const fontName = bold
    ? PDF_FONT_NAMES.sansBold
    : role === "body"
      ? PDF_FONT_NAMES.serif
      : PDF_FONT_NAMES.sans;
  doc.font(fontName);
  return fontName;
}

function withPdfFont(doc, options, render) {
  const previousFont = doc._font?.name;
  setPdfFont(doc, options);
  try {
    return render();
  } finally {
    if (previousFont) doc.font(previousFont);
  }
}

function validateFontConfig(fontConfig = {}) {
  const missing = [
    ["regular", "思源黑体 Regular"],
    ["bold", "思源黑体 Bold"],
    ["serif", "思源宋体 Regular"]
  ].filter(([key]) => !fontConfig[key]).map(([, label]) => label);
  if (missing.length) throw new Error(`${FONT_ERROR_MESSAGE} 缺少：${missing.join("、")}`);
}

module.exports = {
  FONT_ASSET_DIR,
  FONT_ERROR_MESSAGE,
  FONT_FILES,
  PDF_FONT_NAMES,
  resolveFontCandidates,
  registerCjkFonts,
  setPdfFont,
  withPdfFont,
  __private: {
    resolveBundledFontConfig,
    validateFontConfig
  }
};
