function resolveAutoApprovalQualityProfile({ payload = {}, draft = {}, sources = [] } = {}) {
  const explicit = String(payload.qualityProfile || draft.qualityProfile || "").trim();
  if (explicit) return explicit;
  const values = [payload, draft, ...(Array.isArray(sources) ? sources : [])]
    .map((value) => [
      value?.uploader,
      value?.channel,
      value?.sourceType,
      value?.jobOrigin,
      value?.origin,
      value?.jobId,
      value?.id,
      value?.title,
      value?.path
    ].map((item) => String(item || "")).join("\n"))
    .join("\n");
  if (/融资雷达|financing_radar|job_financing_radar_/i.test(values)) return "financing_radar";
  if (/US公司雷达|US雷达|US radar|us_company_radar/i.test(values)) return "us_company_radar";
  return "";
}

function isRadarApprovalQualityProfile(value = "") {
  return ["financing_radar", "us_company_radar"].includes(String(value || "").trim());
}

module.exports = {
  resolveAutoApprovalQualityProfile,
  isRadarApprovalQualityProfile
};
