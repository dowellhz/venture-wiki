"use strict";

const { renderMarkdownEmailHtml } = require("../shared/markdown-email-renderer.js");

function renderWeeklyMarkdownHtml(digest = {}, markdown = "") {
  return renderMarkdownEmailHtml({
    title: digest.subject || digest.title || "本周投融资观察",
    markdown
  });
}

module.exports = { renderWeeklyMarkdownHtml };
