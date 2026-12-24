"use strict";

const { renderMarkdownPdf } = require("../report/public.js");

function renderWeeklyDigestPdf({ digest = {}, markdown = "" } = {}) {
  return renderMarkdownPdf({
    document: digest,
    markdown,
    profile: "weeklyFinancing"
  });
}

module.exports = { renderWeeklyDigestPdf };
