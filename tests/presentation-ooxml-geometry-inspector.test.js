"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const JSZip = require("jszip");

const {
  EMU_PER_POINT,
  inspectPresentationOoxmlGeometry,
  overlapRatio
} = require("../report/pptx/presentation-ooxml-geometry-inspector.js");

test("OOXML geometry inspector reports high-confidence boundary and text overlap findings", async () => {
  const buffer = await buildPptx([
    shapeXml({ id: 2, name: "Left text", x: 100_000, y: 100_000, width: 600_000, height: 300_000, text: "左侧文字" }),
    shapeXml({ id: 3, name: "Right text", x: 200_000, y: 150_000, width: 600_000, height: 300_000, text: "右侧文字" }),
    shapeXml({ id: 4, name: "Outside", x: 950_000, y: 800_000, width: 200_000, height: 100_000, text: "越界" })
  ]);

  const result = await inspectPresentationOoxmlGeometry(buffer, {
    slides: [{ slideId: "slide-1111111111111111" }]
  }, { boundaryToleranceEmu: 0 });

  assert.equal(result.ok, true);
  assert.equal(result.metrics.outOfBoundsCount, 1);
  assert.equal(result.metrics.textOverlapCount, 1);
  assert.ok(result.issues.every((issue) => issue.slideId === "slide-1111111111111111"));
  assert.equal(result.issues.find((issue) => issue.code === "presentation_element_out_of_bounds").elementId, "4");
  assert.equal(result.issues.find((issue) => issue.code === "presentation_text_elements_overlap").relatedElementId, "3");
});

test("OOXML geometry inspector reports deterministic overflow risk without treating autofit as certain truncation", async () => {
  const longText = "这是一个非常长的文本框内容，用于验证在禁用自动缩放时能够识别文字无法完整放入页面元素。";
  const buffer = await buildPptx([
    shapeXml({
      id: 2,
      name: "Unsafe text",
      x: 100_000,
      y: 100_000,
      width: 10 * EMU_PER_POINT,
      height: 20 * EMU_PER_POINT,
      text: longText,
      fontSize: 20,
      autofit: "none"
    }),
    shapeXml({
      id: 3,
      name: "Shrink text",
      x: 500_000,
      y: 500_000,
      width: 10 * EMU_PER_POINT,
      height: 20 * EMU_PER_POINT,
      text: longText,
      fontSize: 20,
      autofit: "normal"
    })
  ]);

  const result = await inspectPresentationOoxmlGeometry(buffer, { slides: [{}] });
  const risks = result.issues.filter((issue) => issue.code === "presentation_text_overflow_risk");

  assert.equal(risks.length, 2);
  assert.equal(risks.find((issue) => issue.elementId === "2").blocking, true);
  assert.equal(risks.find((issue) => issue.elementId === "3").blocking, false);
  assert.match(risks.find((issue) => issue.elementId === "3").message, /pt/);
});

test("OOXML geometry inspector fails through Result for malformed packages", async () => {
  const result = await inspectPresentationOoxmlGeometry(Buffer.from("not a pptx"));

  assert.equal(result.ok, false);
  assert.ok(result.error);
});

test("geometry overlap ratio is relative to the smaller element", () => {
  assert.equal(overlapRatio(
    { x: 0, y: 0, width: 100, height: 100 },
    { x: 50, y: 50, width: 50, height: 50 }
  ), 1);
  assert.equal(overlapRatio(
    { x: 0, y: 0, width: 10, height: 10 },
    { x: 20, y: 20, width: 10, height: 10 }
  ), 0);
});

async function buildPptx(elements) {
  const zip = new JSZip();
  zip.file("ppt/presentation.xml", [
    "<p:presentation xmlns:p=\"p\">",
    "<p:sldSz cx=\"1000000\" cy=\"1000000\"/>",
    "</p:presentation>"
  ].join(""));
  zip.file("ppt/slides/slide1.xml", [
    "<p:sld xmlns:p=\"p\" xmlns:a=\"a\"><p:cSld><p:spTree>",
    ...elements,
    "</p:spTree></p:cSld></p:sld>"
  ].join(""));
  return zip.generateAsync({ type: "nodebuffer" });
}

function shapeXml({
  id,
  name,
  x,
  y,
  width,
  height,
  text = "",
  fontSize = 18,
  autofit = "normal"
}) {
  return [
    "<p:sp>",
    `<p:nvSpPr><p:cNvPr id="${id}" name="${name}"/></p:nvSpPr>`,
    `<p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${width}" cy="${height}"/></a:xfrm></p:spPr>`,
    text ? [
      "<p:txBody>",
      `<a:bodyPr>${autofit === "none" ? "<a:noAutofit/>" : "<a:normAutofit/>"}</a:bodyPr>`,
      `<a:p><a:r><a:rPr sz="${fontSize * 100}"/><a:t>${text}</a:t></a:r></a:p>`,
      "</p:txBody>"
    ].join("") : "",
    "</p:sp>"
  ].join("");
}
