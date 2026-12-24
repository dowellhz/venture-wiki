"use strict";

const JSZip = require("jszip");
const { Result } = require("../../shared/result.js");
const {
  canonicalPresentationNumericToken,
  comparablePresentationText,
  extractPresentationNumericTokens
} = require("./presentation-grounding-tokens.js");
const { buildPresentonSlidesMarkdown } = require("./entry-presentation-presenton-markdown.js");
const {
  acceptedPresentationSlideTitles
} = require("./presentation-cover-title-policy.js");

async function inspectPresentonPptxGrounding(buffer, plan = {}, context = {}) {
  try {
    const zip = await JSZip.loadAsync(buffer);
    const { slideTexts, chartText } = await readVisiblePresentationContent(zip);
    const outputText = `${slideTexts.join(" ")} ${chartText}`;
    const requiredText = buildPresentonSlidesMarkdown(plan).join("\n");
    const missingTitles = findMissingSlideTitles(plan, slideTexts, context);
    const outputLabel = context.renderer === "pptxgenjs" ? "PPT" : "Presenton";
    if (missingTitles.length) {
      return Result.fail(`${outputLabel} 输出缺少逐页标题：${missingTitles.join("、")}`);
    }
    const missingNumbers = missingRequiredNumbers(requiredText, outputText);
    if (missingNumbers.length) {
      return Result.fail(`${outputLabel} 输出缺少输入数字：${missingNumbers.join(", ")}`);
    }
    const unexpectedNumbers = context.renderer === "pptxgenjs"
      ? []
      : findUnexpectedNumbers(requiredText, outputText, plan.slides?.length || 0);
    if (unexpectedNumbers.length) {
      return Result.fail(`${outputLabel} 输出包含未提供数字：${unexpectedNumbers.join(", ")}`);
    }
    const missingEntities = requiredEntities(plan).filter((entity) => (
      !comparablePresentationText(outputText).includes(comparablePresentationText(entity))
    ));
    if (missingEntities.length) {
      return Result.fail(`${outputLabel} 输出缺少关键实体：${missingEntities.join("、")}`);
    }
    return Result.ok({ outputText });
  } catch (error) {
    return Result.fail(error);
  }
}

async function readVisiblePresentationContent(zip) {
  const slidePaths = Object.keys(zip.files).filter((path) => /^ppt\/slides\/slide\d+\.xml$/.test(path))
    .sort((left, right) => slideNumber(left) - slideNumber(right));
  const chartPaths = Object.keys(zip.files).filter((path) => /^ppt\/charts\/chart\d+\.xml$/.test(path));
  const slideXml = await Promise.all(slidePaths.map((path) => zip.file(path).async("string")));
  const chartXml = await Promise.all(chartPaths.map((path) => zip.file(path).async("string")));
  return {
    slideTexts: slideXml.map(extractXmlPresentationContent),
    chartText: extractXmlPresentationContent(chartXml.join("\n"))
  };
}

function extractXmlPresentationContent(xml) {
  const values = [];
  for (const pattern of [/<a:t>([\s\S]*?)<\/a:t>/g, /<c:v>([\s\S]*?)<\/c:v>/g]) {
    for (const match of String(xml || "").matchAll(pattern)) values.push(decodeXml(match[1]));
  }
  return values.join(" ");
}

function missingRequiredNumbers(requiredText, outputText) {
  const required = uniqueCanonicalNumbers(requiredText);
  const output = new Set(uniqueCanonicalNumbers(outputText));
  return required.filter((token) => !output.has(token));
}

function findUnexpectedNumbers(requiredText, outputText, slideCount) {
  const allowed = new Set(uniqueCanonicalNumbers(requiredText));
  for (let page = 1; page <= slideCount; page += 1) allowed.add(String(page));
  return uniqueCanonicalNumbers(outputText).filter((token) => !allowed.has(token));
}

function uniqueCanonicalNumbers(value) {
  return Array.from(new Set(
    extractPresentationNumericTokens(value).map(canonicalPresentationNumericToken)
  ));
}

function requiredEntities(plan) {
  const entities = [];
  for (const slide of plan.slides || []) {
    if (slide.kind === "deal" && slide.company) entities.push(slide.company);
    if (slide.kind === "table") {
      for (const row of slide.rows || []) {
        if (row?.[0] && row[0] !== "-") entities.push(row[0]);
      }
    }
  }
  return Array.from(new Set(entities.map((value) => String(value).trim()).filter(Boolean)));
}

function findMissingSlideTitles(plan, slideTexts, context = {}) {
  return (plan.slides || []).map((slide, index) => {
    const markdown = buildPresentonSlidesMarkdown({ slides: [slide] })[0] || "";
    const title = markdown.split("\n", 1)[0].replace(/^#\s*/, "");
    const slideText = comparablePresentationText(slideTexts[index] || "");
    const matched = acceptedPresentationSlideTitles(slide, title, context).some((candidate) => (
      slideText.includes(comparablePresentationText(candidate))
    ));
    return matched ? "" : title;
  }).filter(Boolean);
}

function slideNumber(path) {
  return Number(String(path).match(/slide(\d+)\.xml$/)?.[1] || 0);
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
  extractXmlPresentationContent,
  findMissingSlideTitles,
  findUnexpectedNumbers,
  inspectPresentonPptxGrounding,
  missingRequiredNumbers,
  requiredEntities
};
