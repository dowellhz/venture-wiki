"use strict";

const { createDerivedArtifactDescriptor } = require("../../shared/derived-artifact-model.js");
const { VC_PRESENTATION_DESIGN_VERSION } = require("./presentation-vc-design-playbook.js");

const ENTRY_PRESENTATION_JOB_TYPE = "entry-presentation-generate";

function describeEntryPresentation(entry = {}, { designVersion = VC_PRESENTATION_DESIGN_VERSION } = {}) {
  const sourceRevision = String(entry.contentHash || entry.updatedAt || entry.createdAt || "").trim();
  const descriptor = createDerivedArtifactDescriptor({
    artifactType: "entry-presentation",
    transformKey: "vc-presentation",
    transformVersion: designVersion,
    sourceRevision,
    dependencies: sourceRevision ? {} : fallbackContent(entry)
  });
  const entryId = String(entry.id || "").trim();
  return {
    artifactId: `entry_presentation_${descriptor.revision.slice(0, 32)}`,
    contentRevision: sourceRevision || descriptor.dependencyHash,
    derivationRevision: descriptor.revision,
    designVersion: String(designVersion || "").trim(),
    entryId,
    jobId: `entry-presentation_${descriptor.revision.slice(0, 32)}`,
    jobType: ENTRY_PRESENTATION_JOB_TYPE
  };
}

function fallbackContent(entry = {}) {
  return {
    id: entry.id || "",
    title: entry.title || "",
    type: entry.type || "",
    summary: entry.summary || "",
    companyIntro: entry.companyIntro || "",
    sections: entry.sections || {},
    formattedSections: entry.formattedSections || {}
  };
}

module.exports = {
  ENTRY_PRESENTATION_JOB_TYPE,
  describeEntryPresentation
};
