"use strict";

const SUPPLEMENTAL_MATERIAL_TYPES = Object.freeze({
  PDF: Object.freeze({
    kind: "pdf",
    sourceType: "user_document",
    label: "PDF 材料",
    defaultFilename: "预研材料.pdf"
  }),
  POWERPOINT: Object.freeze({
    kind: "powerpoint",
    sourceType: "user_presentation",
    label: "PowerPoint 材料",
    defaultFilename: "预研材料.pptx"
  })
});

const USER_SUPPLEMENTAL_SOURCE_TYPES = new Set(
  Object.values(SUPPLEMENTAL_MATERIAL_TYPES).map((item) => item.sourceType)
);

function resolveSupplementalMaterialType(file = {}) {
  const filename = String(file.filename || file.title || "").toLowerCase();
  const mime = String(file.mime || file.contentType || "").toLowerCase();
  if (/\.pdf$/.test(filename) || mime === "application/pdf") {
    return SUPPLEMENTAL_MATERIAL_TYPES.PDF;
  }
  if (/\.(?:ppt|pptx)$/.test(filename) || /powerpoint|presentation/.test(mime)) {
    return SUPPLEMENTAL_MATERIAL_TYPES.POWERPOINT;
  }
  return null;
}

function isSupportedSupplementalMaterial(file = {}) {
  return Boolean(resolveSupplementalMaterialType(file));
}

function isUserSupplementalSourceType(value = "") {
  return USER_SUPPLEMENTAL_SOURCE_TYPES.has(String(value || "").trim());
}

module.exports = {
  SUPPLEMENTAL_MATERIAL_TYPES,
  isSupportedSupplementalMaterial,
  isUserSupplementalSourceType,
  resolveSupplementalMaterialType
};
