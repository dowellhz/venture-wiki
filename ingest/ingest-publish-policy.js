function resolveIngestPublishPolicy({ entryType = "公司", options = {}, material = {}, draft = null } = {}) {
  const reasons = [];
  const normalizedType = String(entryType || options.entryType || draft?.type || "公司").trim() || "公司";
  let autoApprove = options.autoApprove !== false;
  let bypassQualityGate = options.bypassQualityGate === true;
  let requiresHumanReview = false;

  if (normalizedType === "行业") {
    if (options.autoApprove === false || material.autoPublishEligible === false || material.requiresHumanReview === true) {
      reasons.push("industry-report-draft-preserved");
      return {
        autoApprove: false,
        bypassQualityGate: false,
        requiresHumanReview: true,
        reasons
      };
    }
    reasons.push("industry-report-auto-publish");
    return {
      autoApprove: options.autoApprove !== false,
      bypassQualityGate: options.bypassQualityGate !== false,
      requiresHumanReview: false,
      reasons
    };
  }

  if (options.autoApprove === false) {
    autoApprove = false;
    requiresHumanReview = true;
    reasons.push("explicit-auto-approve-disabled");
  }

  if (normalizedType === "公司" && material.requireSourceVerification && !hasUploadedEvidence(material)) {
    autoApprove = false;
    bypassQualityGate = false;
    requiresHumanReview = true;
    reasons.push("public-evidence-insufficient");
  }

  if (bypassQualityGate) reasons.push("quality-gate-bypassed");
  if (autoApprove && !reasons.length) reasons.push("default-auto-publish");

  return { autoApprove, bypassQualityGate, requiresHumanReview, reasons };
}

function resolveRadarQualityProfile({ options = {}, material = {}, draft = {} } = {}) {
  const optionValues = options || {};
  const materialValues = material || {};
  const draftValues = draft || {};
  const explicit = String(optionValues.qualityProfile || draftValues.qualityProfile || materialValues.qualityProfile || "").trim();
  if (isRadarQualityProfile(explicit)) return explicit;
  if (isFinancingRadarSignal(optionValues) || isFinancingRadarSignal(materialValues) || isFinancingRadarSignal(draftValues)) return "financing_radar";
  if (isUsCompanyRadarSignal(optionValues) || isUsCompanyRadarSignal(materialValues) || isUsCompanyRadarSignal(draftValues)) return "us_company_radar";
  return "";
}

function isRadarQualityProfile(value = "") {
  return ["financing_radar", "us_company_radar"].includes(String(value || "").trim());
}

function isFinancingRadarSignal(value = {}) {
  return String(value.uploader || "").trim() === "融资雷达后台"
    || String(value.channel || "").trim() === "融资雷达"
    || String(value.jobOrigin || value.origin || "").trim() === "financing_radar"
    || String(value.jobId || value.id || "").startsWith("job_financing_radar_");
}

function isUsCompanyRadarSignal(value = {}) {
  const sourceType = String(value.sourceType || "").trim();
  const channel = String(value.channel || "").trim();
  const uploader = String(value.uploader || "").trim();
  const origin = String(value.jobOrigin || value.origin || "").trim();
  return sourceType === "US公司雷达"
    || sourceType === "US雷达"
    || channel === "US公司雷达"
    || channel === "US雷达"
    || uploader === "US radar"
    || uploader === "US雷达后台"
    || origin === "us_company_radar";
}

function applyPublishPolicyToOptions(options = {}, policy = {}) {
  return {
    ...options,
    autoApprove: Boolean(policy.autoApprove),
    bypassQualityGate: Boolean(policy.bypassQualityGate),
    publishPolicy: {
      requiresHumanReview: Boolean(policy.requiresHumanReview),
      reasons: Array.isArray(policy.reasons) ? policy.reasons : []
    }
  };
}

function hasUploadedEvidence(material = {}) {
  if (String(material.sourcePriority || "") === "upload-first") return true;
  if (material.dataBase64 || material.stagedPath || material.uploadedFile) return true;
  const sourceType = String(material.sourceType || "").trim();
  if (/上传|员工|飞书资料|批量导入/.test(sourceType)) {
    return String(material.text || "").trim().length > 0;
  }
  const path = String(material.path || material.originalPath || "");
  return /^(browser-local|file|feishu-file):\/\//i.test(path) && String(material.text || "").trim().length > 0;
}

module.exports = {
  applyPublishPolicyToOptions,
  hasUploadedEvidence,
  resolveRadarQualityProfile,
  resolveIngestPublishPolicy
};
