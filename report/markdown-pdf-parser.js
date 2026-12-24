"use strict";

const {
  normalizePdfMarkdown,
  splitMarkdownBlocks
} = require("./entry-pdf-markdown.js");

function parseMarkdownDocument(markdown = "") {
  return splitMarkdownBlocks(normalizePdfMarkdown(markdown)).flatMap((block) => (
    block.type === "table" ? [block] : parseTextBlocks(block.text)
  ));
}

function parseTextBlocks(text = "") {
  const lines = String(text || "").split(/\r?\n/);
  const blocks = [];
  for (let index = 0; index < lines.length; index += 1) {
    const value = String(lines[index] || "").trim();
    if (value === "<!-- pagebreak -->" || value === "\\pagebreak") {
      blocks.push({ type: "pagebreak" });
      continue;
    }
    if (/^```/.test(value)) {
      const code = [];
      index += 1;
      while (index < lines.length && !/^```/.test(String(lines[index] || "").trim())) {
        code.push(lines[index]);
        index += 1;
      }
      blocks.push({ type: "code", text: code.join("\n") });
      continue;
    }
    const heading = value.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2] });
      continue;
    }
    const reference = value.match(/^(\[\d+\])\s+(.*)$/);
    if (reference) {
      blocks.push({ type: "reference", marker: reference[1], text: reference[2] });
      continue;
    }
    const ordered = value.match(/^(\d+[.)])\s+(.*)$/);
    if (ordered) {
      blocks.push({ type: "list", marker: ordered[1], text: ordered[2] });
      continue;
    }
    const bullet = value.match(/^[-*+•]\s+(.*)$/);
    if (bullet) {
      blocks.push({ type: "list", marker: "•", text: bullet[1] });
      continue;
    }
    if (/^[-*_]{3,}$/.test(value)) {
      blocks.push({ type: "rule" });
      continue;
    }
    if (value.startsWith(">")) {
      blocks.push({ type: "quote", text: value.replace(/^>\s?/, "") });
      continue;
    }
    blocks.push({ type: value ? "paragraph" : "blank", text: value });
  }
  return blocks;
}

module.exports = {
  parseMarkdownDocument,
  parseTextBlocks
};
