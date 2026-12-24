"use strict";

const { createCompanyIngestCandidate } = require("../company/public.js");

function applyFinancingCandidateContract(candidate = {}) {
  const contract = createCompanyIngestCandidate({
    companyName: candidate.companyName,
    rawCompanyName: candidate.rawCompanyName || candidate.companyName,
    displayName: candidate.displayName || candidate.companyName,
    aliases: candidate.aliases || candidate.companyAliases,
    source: {
      url: candidate.sourceUrl,
      title: candidate.sourceTitle,
      text: candidate.sourceText || candidate.summary,
      provider: candidate.sourceProvider,
      publishedAt: candidate.sourcePublishedAt
    },
    financing: {
      date: candidate.financingDate,
      round: candidate.round,
      amount: candidate.amount,
      investors: candidate.investors
    },
    workflow: {
      status: candidate.status,
      autoIngestStatus: candidate.autoIngestStatus,
      quality: candidate.sourceStrength || candidate.quality
    }
  }, {
    maxCompanyNameLength: 30
  });
  return {
    ...candidate,
    companyName: contract.companyName,
    rawCompanyName: contract.rawCompanyName,
    displayName: contract.displayName,
    candidateIdentityKey: contract.identityKey,
    companyIngestCandidate: contract,
    companyIngestValidation: contract.validation
  };
}

function assertFinancingCandidateContract(candidate = {}) {
  const next = applyFinancingCandidateContract(candidate);
  if (!next.companyIngestValidation.ok) {
    const reason = next.companyIngestValidation.issues.map((issue) => issue.message || issue.code).join("；");
    throw new Error(reason || "融资雷达候选未通过公司入库契约校验");
  }
  return next;
}

module.exports = {
  applyFinancingCandidateContract,
  assertFinancingCandidateContract
};
