"use strict";

function coverDisplayTitle(value = "") {
  const title = String(value || "行业研究报告")
    .replace(/（?\d{4}[-年]\d{1,2}[-月][^）)]*[）)]?$/u, "")
    .trim();
  if (/医疗行业投融资月度趋势观察/.test(title)) return "医疗行业投融资月报";
  if (/AI\s*行业投融资月度趋势观察/i.test(title)) return "AI 行业投融资月报";
  return title;
}

function acceptedPresentationSlideTitles(slide = {}, expectedTitle = "", { renderer = "" } = {}) {
  const candidates = [expectedTitle];
  if (renderer === "pptxgenjs" && slide.kind === "cover") {
    candidates.push(coverDisplayTitle(slide.title));
  }
  return Array.from(new Set(candidates.map((value) => String(value || "").trim()).filter(Boolean)));
}

module.exports = {
  acceptedPresentationSlideTitles,
  coverDisplayTitle
};
