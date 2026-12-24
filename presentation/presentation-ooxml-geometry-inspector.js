"use strict";

const JSZip = require("jszip");
const { Result } = require("../shared/result.js");

const EMU_PER_POINT = 12_700;
const DEFAULT_BOUNDARY_TOLERANCE_EMU = EMU_PER_POINT;
const DEFAULT_MINIMUM_FONT_PT = 16;

async function inspectPresentationOoxmlGeometry(buffer, plan = {}, options = {}) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    return Result.fail("PPTX geometry inspector requires a non-empty Buffer");
  }
  try {
    const zip = await JSZip.loadAsync(buffer);
    const presentationXml = await requiredXml(zip, "ppt/presentation.xml");
    const canvas = extractSlideSize(presentationXml);
    if (!canvas) return Result.fail("PPTX geometry inspector could not read slide size");
    const slidePaths = Object.keys(zip.files)
      .filter((path) => /^ppt\/slides\/slide\d+\.xml$/.test(path))
      .sort((left, right) => slideNumber(left) - slideNumber(right));
    const slides = [];
    for (const [index, path] of slidePaths.entries()) {
      const xml = await requiredXml(zip, path);
      slides.push(inspectSlideGeometry(xml, {
        canvas,
        slideIndex: index + 1,
        slideId: String(plan.slides?.[index]?.slideId || ""),
        boundaryToleranceEmu: finiteNumber(
          options.boundaryToleranceEmu,
          DEFAULT_BOUNDARY_TOLERANCE_EMU
        ),
        minimumFontPt: finiteNumber(options.minimumFontPt, DEFAULT_MINIMUM_FONT_PT)
      }));
    }
    const issues = slides.flatMap((slide) => slide.issues);
    return Result.ok({
      canvas,
      slides,
      issues,
      metrics: {
        inspectedSlideCount: slides.length,
        inspectedElementCount: slides.reduce((sum, slide) => sum + slide.metrics.elementCount, 0),
        outOfBoundsCount: countIssues(issues, "presentation_element_out_of_bounds"),
        textOverlapCount: countIssues(issues, "presentation_text_elements_overlap"),
        textOverflowRiskCount: countIssues(issues, "presentation_text_overflow_risk"),
        ignoredGroupCount: slides.reduce((sum, slide) => sum + slide.metrics.ignoredGroupCount, 0)
      }
    });
  } catch (error) {
    return Result.fail(error);
  }
}

function inspectSlideGeometry(xml, context) {
  const elements = extractSlideElements(xml);
  const issues = [];
  for (const element of elements) {
    const boundaryIssue = inspectElementBoundary(element, context);
    if (boundaryIssue) issues.push(boundaryIssue);
    const overflowIssue = inspectTextOverflow(element, context);
    if (overflowIssue) issues.push(overflowIssue);
  }
  issues.push(...inspectTextOverlaps(elements, context));
  return {
    slideIndex: context.slideIndex,
    slideId: context.slideId,
    issues,
    metrics: {
      elementCount: elements.length,
      textElementCount: elements.filter((element) => element.text).length,
      ignoredGroupCount: countTopLevelGroups(xml)
    }
  };
}

function extractSlideElements(xml) {
  const elements = [];
  const pattern = /<(p:sp|p:pic|p:graphicFrame|p:cxnSp)\b[\s\S]*?<\/\1>/g;
  for (const match of String(xml || "").matchAll(pattern)) {
    const element = parseElementXml(match[0], match[1]);
    if (element) elements.push(element);
  }
  return elements;
}

function parseElementXml(xml, tag) {
  const transform = String(xml).match(
    /<a:xfrm\b[^>]*>[\s\S]*?<a:off\b[^>]*\bx="(-?\d+)"[^>]*\by="(-?\d+)"[^>]*\/>[\s\S]*?<a:ext\b[^>]*\bcx="(-?\d+)"[^>]*\bcy="(-?\d+)"[^>]*\/>[\s\S]*?<\/a:xfrm>/
  );
  if (!transform) return null;
  const identity = String(xml).match(/<p:cNvPr\b[^>]*\bid="([^"]*)"[^>]*\bname="([^"]*)"/);
  const text = extractText(xml);
  const fontSizes = Array.from(String(xml).matchAll(/<(?:a:rPr|a:defRPr|a:endParaRPr)\b[^>]*\bsz="(\d+)"/g), (match) => (
    Number(match[1]) / 100
  )).filter(Number.isFinite);
  return {
    id: String(identity?.[1] || ""),
    name: decodeXml(identity?.[2] || ""),
    type: tag === "p:sp" ? (text ? "text" : "shape") : tag.slice(2),
    text,
    box: {
      x: Number(transform[1]),
      y: Number(transform[2]),
      width: Number(transform[3]),
      height: Number(transform[4])
    },
    maximumFontPt: fontSizes.length ? Math.max(...fontSizes) : null,
    minimumFontPt: fontSizes.length ? Math.min(...fontSizes) : null,
    hasNormalAutofit: /<a:normAutofit\b/.test(xml),
    hasShapeAutofit: /<a:spAutoFit\b/.test(xml),
    hasNoAutofit: /<a:noAutofit\b/.test(xml),
    insets: extractBodyInsets(xml)
  };
}

function inspectElementBoundary(element, context) {
  const { box } = element;
  if (box.width < 0 || box.height < 0) {
    return geometryIssue(
      "presentation_element_negative_size",
      "critical",
      "PPT 元素包含负数宽度或高度",
      element,
      context
    );
  }
  const tolerance = context.boundaryToleranceEmu;
  const outside = box.x < -tolerance
    || box.y < -tolerance
    || box.x + box.width > context.canvas.width + tolerance
    || box.y + box.height > context.canvas.height + tolerance;
  if (!outside) return null;
  const blocksContent = element.type === "text" || element.type === "graphicFrame";
  return geometryIssue(
    "presentation_element_out_of_bounds",
    blocksContent ? "high" : "medium",
    `PPT 元素超出第 ${context.slideIndex} 页画布`,
    element,
    context,
    { blocking: blocksContent }
  );
}

function inspectTextOverflow(element, context) {
  if (!element.text || element.box.width <= 0 || element.box.height <= 0) return null;
  const fontPt = element.maximumFontPt || context.minimumFontPt;
  const availableWidthPt = Math.max(1, toPoints(element.box.width - element.insets.left - element.insets.right));
  const availableHeightPt = Math.max(1, toPoints(element.box.height - element.insets.top - element.insets.bottom));
  const requiredLines = estimateRequiredLines(element.text, availableWidthPt, fontPt);
  const requiredHeightPt = requiredLines * fontPt * 1.2;
  const scale = Math.min(1, availableHeightPt / requiredHeightPt);
  const projectedFontPt = fontPt * scale;
  const overflowRatio = requiredHeightPt / availableHeightPt;
  const clearlyUnsafe = overflowRatio > 1.2 && element.hasNoAutofit;
  const shrinkBelowMinimum = overflowRatio > 1.05
    && element.hasNormalAutofit
    && projectedFontPt < context.minimumFontPt;
  if (!clearlyUnsafe && !shrinkBelowMinimum) return null;
  return geometryIssue(
    "presentation_text_overflow_risk",
    clearlyUnsafe ? "high" : "medium",
    clearlyUnsafe
      ? `第 ${context.slideIndex} 页文本框预计无法容纳完整文字`
      : `第 ${context.slideIndex} 页文本框可能缩小到 ${projectedFontPt.toFixed(1)}pt`,
    element,
    context,
    {
      blocking: clearlyUnsafe,
      detail: {
        estimatedLines: requiredLines,
        overflowRatio: round(overflowRatio),
        projectedFontPt: round(projectedFontPt)
      }
    }
  );
}

function inspectTextOverlaps(elements, context) {
  const textElements = elements.filter((element) => element.text && element.box.width > 0 && element.box.height > 0);
  const issues = [];
  for (let leftIndex = 0; leftIndex < textElements.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < textElements.length; rightIndex += 1) {
      const left = textElements[leftIndex];
      const right = textElements[rightIndex];
      const ratio = overlapRatio(left.box, right.box);
      if (ratio < 0.2) continue;
      issues.push(geometryIssue(
        "presentation_text_elements_overlap",
        "high",
        `第 ${context.slideIndex} 页两个文本框明显重叠`,
        left,
        context,
        {
          relatedElementId: right.id,
          detail: { overlapRatio: round(ratio), relatedElementName: right.name }
        }
      ));
    }
  }
  return issues;
}

function geometryIssue(code, severity, message, element, context, options = {}) {
  return {
    code,
    category: "geometry",
    severity,
    blocking: options.blocking ?? ["critical", "high"].includes(severity),
    repairable: true,
    message,
    slideId: context.slideId,
    slideIndex: context.slideIndex,
    elementId: element.id,
    elementName: element.name,
    relatedElementId: options.relatedElementId || "",
    box: element.box,
    ...(options.detail ? { detail: options.detail } : {})
  };
}

function extractSlideSize(xml) {
  const match = String(xml || "").match(/<p:sldSz\b[^>]*\bcx="(\d+)"[^>]*\bcy="(\d+)"/);
  if (!match) return null;
  return { width: Number(match[1]), height: Number(match[2]) };
}

function extractBodyInsets(xml) {
  const body = String(xml || "").match(/<a:bodyPr\b([^>]*)>/)?.[1] || "";
  return {
    left: attributeNumber(body, "lIns"),
    top: attributeNumber(body, "tIns"),
    right: attributeNumber(body, "rIns"),
    bottom: attributeNumber(body, "bIns")
  };
}

function extractText(xml) {
  return Array.from(String(xml || "").matchAll(/<a:t>([\s\S]*?)<\/a:t>/g), (match) => decodeXml(match[1]))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

function estimateRequiredLines(text, availableWidthPt, fontPt) {
  const widthUnits = Array.from(String(text || "")).reduce((sum, character) => (
    sum + (character.codePointAt(0) > 0xff ? 1 : 0.55)
  ), 0);
  const unitsPerLine = Math.max(1, availableWidthPt / Math.max(1, fontPt * 0.9));
  return Math.max(1, Math.ceil(widthUnits / unitsPerLine));
}

function overlapRatio(left, right) {
  const width = Math.max(0, Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x));
  const height = Math.max(0, Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y));
  const intersection = width * height;
  const smaller = Math.min(left.width * left.height, right.width * right.height);
  return smaller > 0 ? intersection / smaller : 0;
}

function countTopLevelGroups(xml) {
  return Array.from(String(xml || "").matchAll(/<p:grpSp\b/g)).length;
}

function countIssues(issues, code) {
  return issues.filter((issue) => issue.code === code).length;
}

function attributeNumber(attributes, name) {
  const match = String(attributes || "").match(new RegExp(`\\b${name}="(-?\\d+)"`));
  return Number(match?.[1] || 0);
}

function toPoints(emu) {
  return Number(emu || 0) / EMU_PER_POINT;
}

function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function round(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function slideNumber(path) {
  return Number(String(path).match(/slide(\d+)\.xml$/)?.[1] || 0);
}

async function requiredXml(zip, path) {
  const file = zip.file(path);
  if (!file) throw new Error(`PPTX geometry inspector missing ${path}`);
  return file.async("string");
}

function decodeXml(value) {
  return String(value || "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", "\"")
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

module.exports = {
  DEFAULT_BOUNDARY_TOLERANCE_EMU,
  EMU_PER_POINT,
  extractSlideElements,
  inspectPresentationOoxmlGeometry,
  inspectSlideGeometry,
  overlapRatio
};
