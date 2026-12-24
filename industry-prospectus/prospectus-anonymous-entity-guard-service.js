"use strict";

const { singleLine } = require("../shared/document-analysis-utils.js");

function sanitizeUnverifiedAnonymousEntities(markdown = "", researchDossier = {}) {
  let report = String(markdown || "");
  const blockedMappings = (researchDossier.anonymousEntityMappings || [])
    .filter((item) => item?.status !== "verified" && singleLine(item?.resolvedName))
    .map(normalizeBlockedMapping)
    .filter((item) => item.resolvedName);
  const removedNames = [];
  for (const mapping of blockedMappings) {
    const names = Array.from(new Set([
      mapping.resolvedName,
      mapping.resolvedName.replace(/[（(]\s*(?:候选|candidate)\s*[）)]$/iu, "").trim()
    ].filter(Boolean)));
    for (const name of names.sort((left, right) => right.length - left.length)) {
      if (!report.includes(name)) continue;
      report = report.split(`${name}（或其子公司）`).join("未核验具体身份");
      report = report.split(`${name}(或其子公司)`).join("未核验具体身份");
      report = report.split(name).join("未核验具体身份");
      removedNames.push(name);
    }
  }
  report = report
    .replace(/系统判断为未核验具体身份的可能性(?:极高|较高|较大)/gu, "具体身份尚未核验")
    .replace(/未核验具体身份（候选）/gu, "未核验具体身份");
  return {
    report,
    changed: removedNames.length > 0,
    removedNames: Array.from(new Set(removedNames)),
    blockedMappingCount: blockedMappings.length
  };
}

function normalizeBlockedMapping(item = {}) {
  return {
    anonymousLabel: singleLine(item.anonymousLabel),
    resolvedName: singleLine(item.resolvedName),
    status: singleLine(item.status)
  };
}

module.exports = {
  sanitizeUnverifiedAnonymousEntities
};
