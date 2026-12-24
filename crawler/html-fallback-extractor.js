"use strict";

const { JSDOM } = require("jsdom");
const { Readability } = require("@mozilla/readability");
const TurndownService = require("turndown");
const { dedupeRepeatedBlocks } = require("./extraction-text-utils.js");
const { extractTitle, htmlToText } = require("./url-utils.js");

function extractHtmlFallbackCandidates({ html = "", url = "", title = "" } = {}) {
  return [
    extractWithReadability(html, { url, title }),
    extractWithPlainText(html, { title })
  ];
}

function extractWithReadability(html, { url, title }) {
  try {
    const dom = new JSDOM(html, { url: url || "https://example.com/" });
    const article = new Readability(dom.window.document).parse();
    if (!article?.content && !article?.textContent) return { ok: false, engine: "readability", error: "no article" };
    const turndown = new TurndownService({
      headingStyle: "atx",
      bulletListMarker: "-",
      codeBlockStyle: "fenced"
    });
    const markdown = article.content ? turndown.turndown(article.content) : article.textContent;
    return {
      ok: true,
      engine: "readability",
      title: article.title || title || "",
      markdown: dedupeRepeatedBlocks(markdown),
      text: dedupeRepeatedBlocks(article.textContent || markdown || "")
    };
  } catch (error) {
    return { ok: false, engine: "readability", error: error.message };
  }
}

function extractWithPlainText(html, { title }) {
  const text = dedupeRepeatedBlocks(htmlToText(html));
  return {
    ok: Boolean(text),
    engine: "html-to-text",
    title: title || extractTitle(html),
    markdown: text,
    text
  };
}

module.exports = { extractHtmlFallbackCandidates };
