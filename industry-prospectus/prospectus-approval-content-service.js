"use strict";

const {
  normalizeProspectusPublicationReport
} = require("./prospectus-report-contract-service.js");
const { sanitizeProspectusAiHypothesisAppendix } = require("./prospectus-ai-hypothesis-service.js");

async function prepareProspectusApprovalContent({
  researchTemplate, companyIntro, options, audit, reviewer, draft, title
}) {
  if (researchTemplate !== "prospectus_analysis") return companyIntro;
  const sanitized = sanitizeProspectusAiHypothesisAppendix(companyIntro);
  let report = sanitized.report;
  if (sanitized.removed && options.audit !== false) {
    await audit.record("prospectus.ai_hypothesis.cleaned", {
      actor: reviewer, draftId: draft.id, title, reason: sanitized.reason
    });
  }
  const publication = normalizeProspectusPublicationReport(report);
  report = publication.report;
  if (publication.changed && options.audit !== false) {
    await audit.record("prospectus.publication_contract.normalized", {
      actor: reviewer,
      draftId: draft.id,
      title,
      normalizedStance: publication.normalizedStance,
      normalizedValuation: publication.normalizedValuation
    });
  }
  return report;
}

module.exports = { prepareProspectusApprovalContent };
