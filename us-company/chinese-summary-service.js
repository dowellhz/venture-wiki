function buildChineseCandidateSummary(candidate = {}) {
  const funding = buildFundingSummary(candidate);
  return {
    nameZh: candidate.nameZh || "",
    oneLinerZh: candidate.oneLinerZh || "",
    descriptionZh: candidate.descriptionZh || "",
    fundingSummaryZh: candidate.fundingSummaryZh || funding,
    translationConfidence: candidate.oneLinerZh || candidate.descriptionZh ? 0.85 : (funding ? 0.6 : 0.5)
  };
}

function buildFundingSummary(candidate = {}) {
  const parts = [
    candidate.fundingRound,
    candidate.fundingAmount,
    candidate.investors ? `投资方包括 ${candidate.investors}` : ""
  ].filter(Boolean);
  if (!parts.length) return "";
  return `融资信息：${parts.join("，")}`;
}

module.exports = { buildChineseCandidateSummary };
