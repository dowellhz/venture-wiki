"use strict";

const { stripMissingInfoText } = require("../shared/no-evidence-text.js");

function isMissingInfo(value) {
  const text = String(value || "");
  return !stripMissingInfoPhrases(text).trim();
}

function stripMissingInfoPhrases(value) {
  return stripMissingInfoText(value)
    .replace(/需人工打开来源核验[。.\s]*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

module.exports = {
  isMissingInfo,
  stripMissingInfoPhrases
};
