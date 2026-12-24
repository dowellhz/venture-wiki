const {
  FONT_ERROR_MESSAGE,
  resolveFontCandidates
} = require("./entry-pdf-fonts.js");
const { buildPdfBufferWithFonts } = require("./entry-pdf-renderer.js");
const { safeFilename } = require("./entry-pdf-entry-rules.js");
const {
  shouldRenderPdfSections,
  visibleOrderedSections,
  parsePdfKeyValueLine
} = require("./entry-pdf-section-renderer.js");
const { sourceDetailForPdfRef } = require("./entry-pdf-source-references.js");

function createEntryPdfService({ readEntryPdfBundle = null } = {}) {
  async function renderEntryPdf(entryId) {
    if (!readEntryPdfBundle) {
      return { ok: false, status: 503, error: "Entry PDF bundle reader unavailable" };
    }
    const bundle = await readEntryPdfBundle(entryId);
    if (bundle?.unavailable) {
      return { ok: false, status: 503, error: "Entry PDF bundle reader unavailable" };
    }
    const state = bundle?.state || { entries: [], sources: [] };
    const entry = bundle?.entry || (state.entries || []).find((item) => item.id === entryId);
    if (!entry) return { ok: false, status: 404, error: "条目不存在" };

    const fontCandidates = resolveFontCandidates();
    if (!fontCandidates.length) {
      return {
        ok: false,
        status: 500,
        error: FONT_ERROR_MESSAGE
      };
    }

    const result = await buildPdfBufferWithFonts(entry, state, fontCandidates);
    if (!result.ok) {
      return {
        ok: false,
        status: 500,
        error: `${FONT_ERROR_MESSAGE} 最后一次错误：${result.error || "未知字体错误"}`
      };
    }
    return {
      ok: true,
      buffer: result.buffer,
      filename: `${safeFilename(entry.title || "entry")}.pdf`
    };
  }

  return { renderEntryPdf };
}

module.exports = {
  createEntryPdfService,
  __private: {
    parsePdfKeyValueLine,
    shouldRenderPdfSections,
    visibleOrderedSections,
    sourceDetailForPdfRef
  }
};
