"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  extractDrawingParagraphs,
  extractPptxMarkdown,
  resolvePresentationSlidePaths
} = require("../ingest/material/pptx-fallback-extraction-service.js");

test("PPTX fallback keeps presentation order, slide text, tables and speaker notes", () => {
  const entries = new Map([
    ["ppt/presentation.xml", xmlBuffer(`
      <p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst>
        <p:sldId id="256" r:id="rId2"/>
        <p:sldId id="257" r:id="rId1"/>
      </p:sldIdLst></p:presentation>
    `)],
    ["ppt/_rels/presentation.xml.rels", xmlBuffer(`
      <Relationships>
        <Relationship Target="slides/slide1.xml" Type="slide" Id="rId1"/>
        <Relationship Id="rId2" Type="slide" Target="slides/slide2.xml"/>
      </Relationships>
    `)],
    ["ppt/slides/slide1.xml", xmlBuffer(slideXml("商业模式", "按年订阅 &amp; 项目交付"))],
    ["ppt/slides/slide2.xml", xmlBuffer(slideXml("品览科技", "Pre-B 轮融资 2 亿元"))],
    ["ppt/slides/_rels/slide2.xml.rels", xmlBuffer(`
      <Relationships>
        <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide2.xml"/>
      </Relationships>
    `)],
    ["ppt/notesSlides/notesSlide2.xml", xmlBuffer(slideXml("演示提示", "客户数字需会后核实"))]
  ]);

  assert.deepEqual(resolvePresentationSlidePaths(entries), [
    "ppt/slides/slide2.xml",
    "ppt/slides/slide1.xml"
  ]);
  const markdown = extractPptxMarkdown(entries);
  assert.match(markdown, /^# 演示文稿/);
  assert.match(markdown, /## 第 1 页[\s\S]*品览科技[\s\S]*Pre-B 轮融资 2 亿元/);
  assert.match(markdown, /### 演讲者备注[\s\S]*客户数字需会后核实/);
  assert.match(markdown, /## 第 2 页[\s\S]*商业模式[\s\S]*按年订阅 & 项目交付/);
});

test("PPTX drawing text extraction preserves breaks and removes adjacent duplicates", () => {
  const paragraphs = extractDrawingParagraphs(`
    <a:p><a:r><a:t>第一行</a:t></a:r><a:br/><a:r><a:t>第二行</a:t></a:r></a:p>
    <a:p><a:r><a:t>第二行</a:t></a:r></a:p>
    <a:p><a:r><a:t>第二行</a:t></a:r></a:p>
  `);
  assert.deepEqual(paragraphs, ["第一行\n第二行", "第二行"]);
});

function slideXml(...paragraphs) {
  return `<p:sld xmlns:p="p" xmlns:a="a">${paragraphs
    .map((value) => `<a:p><a:r><a:t>${value}</a:t></a:r></a:p>`)
    .join("")}</p:sld>`;
}

function xmlBuffer(value) {
  return Buffer.from(value);
}
