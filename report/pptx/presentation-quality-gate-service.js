"use strict";

const {
  inspectPresentonPptxGrounding
} = require("./presenton-pptx-grounding-inspector.js");
const {
  createPresentationQualityReport
} = require("./presentation-quality-report.js");
const {
  createPresentationQualityGateService: createQualityGateCore,
  inspectPresentationOoxmlGeometry
} = require("../../presentation/index.js");

function createPresentationQualityGateService({
  inspectGrounding = inspectPresentonPptxGrounding,
  inspectGeometry = inspectPresentationOoxmlGeometry,
  createReport = createPresentationQualityReport,
  now = () => Date.now()
} = {}) {
  return createQualityGateCore({ inspectGrounding, inspectGeometry, createReport, now });
}

function describePresentationQualityFailure(report = {}) {
  const messages = (report.blockingIssues || []).map((finding) => finding.message).filter(Boolean);
  return messages.length ? messages.join("；") : "PPT 质量门未通过";
}

module.exports = {
  createPresentationQualityGateService,
  describePresentationQualityFailure
};
