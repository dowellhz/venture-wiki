"use strict";

const MIN_USEFUL_TEXT_CHARS = 120;

function buildSupplementalMaterialTrace(materials = []) {
  return (Array.isArray(materials) ? materials : []).map((material) => ({
    id: String(material?.id || "").trim(),
    filename: String(material?.filename || "").trim(),
    sourceType: String(material?.sourceType || "user_document").trim(),
    engine: String(material?.engine || "").trim(),
    textChars: String(material?.text || "").trim().length,
    truncated: Boolean(material?.truncated)
  })).filter((material) => material.id || material.filename);
}

function inspectSupplementalMaterialAnalysis(brief = {}) {
  const materials = Array.isArray(brief.researchTrace?.supplementalMaterials)
    ? brief.researchTrace.supplementalMaterials
    : [];
  if (!materials.length) return { ok: true, findings: [], requiredClaimCount: 0 };
  const findings = [];
  const unusable = materials.filter((material) => Number(material?.textChars || 0) < MIN_USEFUL_TEXT_CHARS);
  if (unusable.length) {
    findings.push(finding(
      "supplemental_material_text_missing",
      "fatal",
      `补充材料有效文本不足：${unusable.map(materialLabel).join("、")}`
    ));
  }
  const analysis = brief.sections?.materialAnalysis;
  if (serializedLength(analysis) < 240) {
    findings.push(finding(
      "supplemental_material_analysis_missing",
      "fatal",
      "补充材料未形成可见的结构化分析"
    ));
  }
  const materialIds = new Set(materials.map((material) => material.id).filter(Boolean));
  const citedClaims = (Array.isArray(brief.claims) ? brief.claims : []).filter((claim) => (
    (Array.isArray(claim?.sourceIds) ? claim.sourceIds : []).some((id) => materialIds.has(id))
  ));
  const requiredClaimCount = requiredMaterialClaimCount(materials);
  if (citedClaims.length < requiredClaimCount) {
    findings.push(finding(
      "supplemental_material_claims_missing",
      "fatal",
      `补充材料只形成 ${citedClaims.length} 条可追溯陈述，至少需要 ${requiredClaimCount} 条`
    ));
  }
  return {
    ok: !findings.some((item) => item.severity === "fatal"),
    findings,
    requiredClaimCount
  };
}

function requiredMaterialClaimCount(materials = []) {
  const totalChars = materials.reduce((sum, material) => sum + Number(material?.textChars || 0), 0);
  if (totalChars >= 5000) return 5;
  if (totalChars >= 1000) return 3;
  return totalChars >= MIN_USEFUL_TEXT_CHARS ? 1 : 0;
}

function serializedLength(value) {
  try {
    return JSON.stringify(value || "").length;
  } catch {
    return 0;
  }
}

function materialLabel(material = {}) {
  return material.filename || material.id || "未命名材料";
}

function finding(code, severity, message) {
  return { code, severity, message };
}

module.exports = {
  buildSupplementalMaterialTrace,
  inspectSupplementalMaterialAnalysis,
  requiredMaterialClaimCount
};
