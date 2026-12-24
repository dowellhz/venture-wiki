"use strict";

const { mapSectionToBasicInfoField } = require("./wiki-lint-basic-info-patch-adapter.js");

function resolvePatchOperationTarget(operation = {}) {
  const path = String(operation.path || "").trim();
  if (path === "summary") {
    return {
      ok: true,
      kind: "entryText",
      path,
      storagePath: "summary",
      key: "summary"
    };
  }
  if (!path.startsWith("sections.")) {
    return { ok: false, error: `Unsupported patch path: ${path}` };
  }
  const sectionField = path.slice("sections.".length).trim();
  if (!sectionField) return { ok: false, error: "Invalid section path" };
  const basicInfoField = mapSectionToBasicInfoField(sectionField);
  if (basicInfoField) {
    return {
      ok: true,
      kind: "basicInfo",
      path,
      storagePath: `companyIntroData.basicInfo.${basicInfoField}`,
      key: basicInfoField,
      sectionField,
      mirrors: ["companyIntro"]
    };
  }
  return {
    ok: true,
    kind: "sectionText",
    path,
    storagePath: `sections.${sectionField}`,
    key: sectionField,
    sectionField
  };
}

module.exports = {
  resolvePatchOperationTarget
};
