"use strict";

const INDUSTRY_PAPER_JOB_TYPE = "industry-paper-analysis";
const INDUSTRY_PROSPECTUS_JOB_TYPE = "industry-prospectus-analysis";
const INDUSTRY_DOCUMENT_JOB_TYPES = [
  INDUSTRY_PAPER_JOB_TYPE,
  INDUSTRY_PROSPECTUS_JOB_TYPE
];

function isIndustryDocumentJob(job = {}) {
  return INDUSTRY_DOCUMENT_JOB_TYPES.includes(String(job.type || ""));
}

module.exports = {
  INDUSTRY_DOCUMENT_JOB_TYPES,
  INDUSTRY_PAPER_JOB_TYPE,
  INDUSTRY_PROSPECTUS_JOB_TYPE,
  isIndustryDocumentJob
};
