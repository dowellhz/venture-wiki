"use strict";

const PDFDocument = require("pdfkit");
const {
  registerCjkFonts,
  setPdfFont
} = require("../entry-pdf-fonts.js");
const { paintPageBackground } = require("./pdf-page-decoration.js");
const { assertValidPdfBuffer } = require("./pdf-render-inspector.js");
const { resolvePdfProfile } = require("./pdf-theme.js");

function buildPdfDocument({
  fontConfig,
  profile = "research",
  profileOverrides = {},
  title = "研究报告",
  subject = "",
  author = "",
  render,
  decorate = null
} = {}) {
  return new Promise((resolve, reject) => {
    const resolvedProfile = resolvePdfProfile(profile, profileOverrides);
    const chunks = [];
    const doc = new PDFDocument({
      size: "A4",
      margin: resolvedProfile.margin,
      bufferPages: true,
      info: {
        Title: String(title || "研究报告"),
        Subject: String(subject || title || "研究报告"),
        Author: String(author || resolvedProfile.creator),
        Creator: String(resolvedProfile.creator)
      }
    });
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("error", fail);
    doc.on("end", () => {
      if (settled) return;
      try {
        const buffer = Buffer.concat(chunks);
        assertValidPdfBuffer(buffer);
        settled = true;
        resolve(buffer);
      } catch (error) {
        fail(error);
      }
    });
    doc.on("pageAdded", () => paintPageBackground(doc, resolvedProfile.theme));

    try {
      paintPageBackground(doc, resolvedProfile.theme);
      registerCjkFonts(doc, fontConfig);
      setPdfFont(doc, { role: "body" });
      render?.(doc, resolvedProfile);
      decorate?.(doc, resolvedProfile);
      doc.end();
    } catch (error) {
      fail(error);
      try {
        doc.end();
      } catch {
        // The original rendering error remains authoritative.
      }
    }
  });
}

module.exports = {
  buildPdfDocument
};
