"use strict";

const MAX_CONTENT_TITLE_VISUAL_UNITS = 44;
const MAX_ILLUSTRATED_TITLE_VISUAL_UNITS = 24;

function presentationTitleVisualUnits(value = "") {
  return Array.from(normalizePresentationTitle(value)).reduce(
    (total, character) => total + (character.codePointAt(0) > 0xff ? 2 : 1),
    0
  );
}

function isPresentationTitleWithinBudget(value, maximum = MAX_CONTENT_TITLE_VISUAL_UNITS) {
  const title = normalizePresentationTitle(value);
  return Boolean(title) && presentationTitleVisualUnits(title) <= maximum;
}

function selectConcisePresentationTitle(value, alternatives = [], maximum = MAX_CONTENT_TITLE_VISUAL_UNITS) {
  const original = normalizePresentationTitle(value);
  if (isPresentationTitleWithinBudget(original, maximum)) return original;
  const concise = alternatives.map(normalizePresentationTitle)
    .find((candidate) => isPresentationTitleWithinBudget(candidate, maximum));
  return concise || clipPresentationTitle(original, maximum);
}

function clipPresentationTitle(value, maximum = MAX_CONTENT_TITLE_VISUAL_UNITS) {
  const title = normalizePresentationTitle(value);
  if (!title || isPresentationTitleWithinBudget(title, maximum)) return title;
  const limit = Math.max(1, maximum - 2);
  let units = 0;
  let output = "";
  for (const character of Array.from(title)) {
    const nextUnits = character.codePointAt(0) > 0xff ? 2 : 1;
    if (units + nextUnits > limit) break;
    output += character;
    units += nextUnits;
  }
  return `${output.replace(/[，。；：、,.;:\s]+$/u, "")}…`;
}

function equivalentPresentationText(left, right) {
  const normalize = (value) => normalizePresentationTitle(value)
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .toLowerCase();
  const leftValue = normalize(left);
  return Boolean(leftValue) && leftValue === normalize(right);
}

function normalizePresentationTitle(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

module.exports = {
  MAX_CONTENT_TITLE_VISUAL_UNITS,
  MAX_ILLUSTRATED_TITLE_VISUAL_UNITS,
  clipPresentationTitle,
  equivalentPresentationText,
  isPresentationTitleWithinBudget,
  presentationTitleVisualUnits,
  selectConcisePresentationTitle
};
