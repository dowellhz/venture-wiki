const { normalizeCompanySourceRole } = require("../shared/company-source-role.js");

function prepareIngestMaterials(payload = {}) {
  const materials = Array.isArray(payload.materials) ? payload.materials : [];
  const entryType = normalizeEntryType(payload.entryType || payload.type || "公司");
  const requestedName = String(payload.entryName || payload.title || payload.companyName || "").trim();
  const companyName = entryType === "公司" ? String(payload.companyName || requestedName).trim() : "";
  const entryName = entryType === "公司" ? companyName : requestedName;
  const fallbackName = entryName || companyName;
  const normalizedMaterials = materials.length ? materials : [{
    title: `${fallbackName || entryType} 空白入库`,
    text: "",
    path: entryType === "公司" ? `company-only://${companyName}` : `entry-only://${entryType}/${fallbackName || "untitled"}`,
    version: entryType === "公司" ? "company-only-v1" : "entry-only-v1",
    companyName: entryType === "公司" ? companyName : "",
    entryName,
    entryType
  }];
  const options = {
    uploader: payload.uploader || "网页上传",
    channel: payload.channel || "网页上传",
    sourceType: payload.sourceType || "员工上传资料",
    tags: Array.isArray(payload.tags) ? payload.tags.map((tag) => String(tag || "").trim()).filter(Boolean) : [],
    companyName,
    entryType,
    entryName: fallbackName,
    researchTemplate: entryType === "行业" ? normalizeResearchTemplate(payload.researchTemplate) : "",
    researchRequirements: entryType === "行业" ? normalizeResearchRequirements(payload.researchRequirements) : "",
    autoApprove: payload.autoApprove !== false,
    bypassQualityGate: payload.bypassQualityGate !== false,
    versionReason: String(payload.versionReason || "").trim(),
    versionSource: String(payload.versionSource || "ingest").trim() || "ingest"
  };
  return { companyName, normalizedMaterials, options };
}

function normalizeIncomingMaterial(material, companyName, now) {
  const entryType = normalizeEntryType(material.entryType || material.type || "公司");
  const materialCompanyName = entryType === "公司" ? String(material.companyName || companyName).trim() : "";
  return {
    title: material.title || "未命名资料",
    text: material.text || "",
    dataBase64: material.dataBase64 || "",
    stagedPath: material.stagedPath || "",
    uploadedFile: material.uploadedFile || null,
    mime: material.mime || "",
    size: material.size || 0,
    companyName: materialCompanyName,
    entryName: String(material.entryName || "").trim(),
    entryType,
    path: material.path || "browser-upload://manual",
    originalPath: material.originalPath || "",
    version: material.version || "v1",
    assets: material.assets || [],
    channel: material.channel || "",
    sourceType: material.sourceType || "",
    publicPages: Array.isArray(material.publicPages) ? material.publicPages : [],
    supportingSources: Array.isArray(material.supportingSources)
      ? material.supportingSources.map(normalizeSupportingSource).filter(Boolean)
      : [],
    researchPlan: material.researchPlan || { gaps: [], queries: [] },
    sourceRole: normalizeCompanySourceRole(material.sourceRole),
    sourcePriority: material.sourcePriority || "",
    companyIngestCandidate: normalizeCompanyIngestCandidate(material.companyIngestCandidate),
    generationInstructions: String(material.generationInstructions || "").trim(),
    syncedAt: now()
  };
}

function normalizeCompanyIngestCandidate(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return JSON.parse(JSON.stringify(value));
}

function normalizeSupportingSource(source = {}) {
  const title = String(source.title || source.sourceTitle || "").trim();
  const text = String(source.text || source.rawText || source.excerpt || source.summary || "").trim();
  const path = String(source.path || source.url || source.sourceUrl || "").trim();
  if (!title && !text && !path) return null;
  return {
    title: title || path || "补充来源",
    text,
    path,
    originalPath: String(source.originalPath || source.url || source.sourceUrl || "").trim(),
    sourceType: String(source.sourceType || "").trim(),
    channel: String(source.channel || "").trim(),
    sourcePriority: String(source.sourcePriority || source.sourceStrength || "").trim(),
    requireSourceVerification: Boolean(source.requireSourceVerification),
    publicPages: Array.isArray(source.publicPages) ? source.publicPages : []
  };
}

function normalizeEntryType(value) {
  const normalized = String(value || "公司").trim();
  return ["公司", "行业", "速递", "人物", "政策法规"].includes(normalized) ? normalized : "公司";
}

function normalizeResearchTemplate(value) {
  const normalized = String(value || "industry_overview").trim();
  return ["industry_overview", "technical", "commercial", "investment"].includes(normalized) ? normalized : "industry_overview";
}

function normalizeResearchRequirements(value) {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 20)
    .join("\n");
}

module.exports = { prepareIngestMaterials, normalizeIncomingMaterial, normalizeSupportingSource };
