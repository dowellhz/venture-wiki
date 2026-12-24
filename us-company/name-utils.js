"use strict";

const {
  normalizeUsCompanyLookupName,
  stripEnglishCompanySuffix,
  stripCompanySuffix
} = require("../shared/company-name-normalizer.js");

function stripUsCompanySuffix(value) {
  let text = String(value || "").trim();
  let previous = "";
  while (text && text !== previous) {
    previous = text;
    text = stripCompanySuffix(stripEnglishCompanySuffix(text)).trim();
  }
  return text;
}

module.exports = {
  normalizeUsCompanyLookupName,
  stripUsCompanySuffix
};
