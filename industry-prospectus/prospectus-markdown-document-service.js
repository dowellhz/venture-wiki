"use strict";

const MarkdownIt = require("markdown-it");

const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false });

function parseProspectusMarkdownDocument(value = "") {
  const source = String(value || "").replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const lines = source.split("\n");
  const tokens = markdown.parse(source, {});
  const headings = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.type !== "heading_open" || !Array.isArray(token.map)) continue;
    const inline = tokens[index + 1]?.type === "inline" ? tokens[index + 1] : null;
    headings.push({
      level: Number(String(token.tag || "").slice(1)) || 0,
      title: readInlineText(inline),
      startLine: token.map[0],
      bodyStartLine: token.map[1],
      endLine: lines.length
    });
  }
  for (let index = 0; index < headings.length; index += 1) {
    const heading = headings[index];
    const next = headings.slice(index + 1).find((candidate) => candidate.level <= heading.level);
    heading.endLine = next ? next.startLine : lines.length;
  }
  return { source, lines, headings };
}

function readInlineText(token) {
  if (!token) return "";
  const children = Array.isArray(token.children) ? token.children : [];
  if (!children.length) return String(token.content || "").trim();
  return children
    .filter((child) => ["text", "code_inline", "html_inline", "image"].includes(child.type))
    .map((child) => child.type === "image" ? String(child.content || child.attrGet?.("alt") || "") : String(child.content || ""))
    .join("")
    .trim();
}

module.exports = {
  parseProspectusMarkdownDocument,
  readInlineText
};
