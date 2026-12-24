"use strict";

const DEFAULT_MAXIMUM_RISK_SLIDES = 1;
const DEFAULT_MAXIMUM_BULLETS = 6;

function consolidatePresentationRiskSlides(slides = [], options = {}) {
  const maximum = Math.max(1, Number(options.maximumRiskSlides) || DEFAULT_MAXIMUM_RISK_SLIDES);
  const riskSlides = slides.filter(isRiskNarrativeSlide);
  if (riskSlides.length <= maximum) return slides;
  const retained = riskSlides.slice(0, maximum);
  const overflow = riskSlides.slice(maximum);
  const replacements = new Map(retained.map((slide, index) => [slide, mergeRiskSlides([
    slide,
    ...(index === maximum - 1 ? overflow : [])
  ], options)]));
  const removed = new Set(overflow);
  return slides.flatMap((slide) => {
    if (removed.has(slide)) return [];
    return [replacements.get(slide) || slide];
  });
}

function mergeRiskSlides(slides, options = {}) {
  const anchor = slides[0] || {};
  const {
    statement: _statement,
    support: _support,
    bulletGroups: _bulletGroups,
    ...base
  } = anchor;
  return {
    ...base,
    kind: "bullets",
    role: "risk",
    kicker: "DATA VERIFICATION",
    title: "数据核验与反证条件",
    bullets: uniqueStrings(slides.flatMap(riskSlideBullets))
      .slice(0, Math.max(1, Number(options.maximumBullets) || DEFAULT_MAXIMUM_BULLETS)),
    takeaway: slides.map((slide) => String(slide.takeaway || "").trim()).find(Boolean) || "",
    evidenceSnippets: uniqueStrings(slides.flatMap((slide) => slide.evidenceSnippets || [])),
    evidenceRefs: uniqueStrings(slides.flatMap((slide) => slide.evidenceRefs || [])),
    factIds: uniqueStrings(slides.flatMap((slide) => slide.factIds || []))
  };
}

function isRiskNarrativeSlide(slide = {}) {
  return slide.role === "risk" && ["bullets", "thesis"].includes(slide.kind);
}

function riskSlideBullets(slide = {}) {
  if (slide.kind === "thesis") return [slide.statement, ...(slide.support || [])];
  return slide.bullets || [];
}

function uniqueStrings(values = []) {
  const seen = new Set();
  return values.map((value) => String(value || "").trim()).filter((value) => {
    if (!value || seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

module.exports = {
  consolidatePresentationRiskSlides,
  isRiskNarrativeSlide,
  mergeRiskSlides
};
