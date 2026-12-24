"use strict";

const { buildFormattedSections, mergePublishedCompanyAliases } = require("../company/entry-integration-public.js");
const { attachEntryClaims } = require("./entry-claims-service.js");
const { createEntryStateMachine, setInitialEntryStatus } = require("./entry-state-machine.js");

class EntryBuilder {
  constructor(base = {}, options = {}) {
    this.entry = options.mutable ? base : clonePlainObject(base);
    this.now = typeof options.now === "function" ? options.now : () => new Date().toISOString();
  }

  static from(base = {}, options = {}) {
    return new EntryBuilder(base, options);
  }

  static mutate(base = {}, options = {}) {
    return new EntryBuilder(base, { ...options, mutable: true });
  }

  withId(id) {
    this.entry.id = id;
    return this;
  }

  withTitle(title) {
    this.entry.title = String(title || "").trim();
    return this;
  }

  withType(type) {
    this.entry.type = type || "公司";
    return this;
  }

  withStatus(status) {
    if (!this.entry.status) {
      setInitialEntryStatus(this.entry, status);
      return this;
    }
    if (this.entry.status === status) return this;
    const result = createEntryStateMachine(this.entry, { now: this.now }).transition(status);
    if (!result.ok) throw new Error(result.error);
    return this;
  }

  withOwner(owner) {
    this.entry.owner = owner || "待分配";
    return this;
  }

  withSummary(summary) {
    this.entry.summary = summary || "";
    return this;
  }

  withCompanyIntro(companyIntro) {
    this.entry.companyIntro = companyIntro || "";
    return this;
  }

  withCompanyIntroData(companyIntroData) {
    this.entry.companyIntroData = companyIntroData || {};
    return this;
  }

  withSections(sections = {}, options = {}) {
    const type = options.type || this.entry.type;
    const normalized = options.normalizeSections ? options.normalizeSections(type, sections || {}) : (sections || {});
    this.entry.sections = options.syncCompanyIntroSection
      ? options.syncCompanyIntroSection(type, normalized, options.companyIntro || this.entry.companyIntro || "")
      : normalized;
    return this;
  }

  withFormattedSections(preferredFormattedSections = {}, options = {}) {
    this.entry.formattedSections = buildFormattedSections(this.entry.sections || {}, preferredFormattedSections || {}, {
      companyIntroData: options.companyIntroData || this.entry.companyIntroData || {},
      title: options.title || this.entry.title || ""
    });
    return this;
  }

  withFormattedSectionsValue(formattedSections = {}) {
    this.entry.formattedSections = formattedSections || {};
    return this;
  }

  withSources(sourceIds = [], options = {}) {
    if (options.repo && options.mode === "add" && typeof options.repo.addEntrySourceIds === "function") {
      options.repo.addEntrySourceIds(this.entry, sourceIds || []);
      return this;
    }
    if (options.repo && options.mode === "set" && typeof options.repo.setEntrySourceIds === "function") {
      this.entry.sourceIds = options.repo.setEntrySourceIds(this.entry, sourceIds || []);
      return this;
    }
    const current = options.merge ? (this.entry.sourceIds || []) : [];
    this.entry.sourceIds = uniqueDefined([...current, ...(sourceIds || [])]);
    return this;
  }

  withTags(tags = [], options = {}) {
    const excluded = new Set(options.exclude || []);
    const current = options.merge ? (this.entry.tags || []) : [];
    this.entry.tags = uniqueDefined([...current, ...(tags || [])]).filter((tag) => !excluded.has(tag));
    return this;
  }

  withResearchMetadata({ renderMode, researchTemplate, researchPlan } = {}) {
    if (renderMode !== undefined) this.entry.renderMode = renderMode;
    if (researchTemplate !== undefined) this.entry.researchTemplate = researchTemplate;
    if (researchPlan !== undefined) this.entry.researchPlan = researchPlan;
    return this;
  }

  withCitations(citationEvidenceService, sources = [], options = {}) {
    this.entry.citations = citationEvidenceService?.buildEntryCitations
      ? citationEvidenceService.buildEntryCitations(this.entry, sources)
      : (options.fallback || this.entry.citations || {});
    return this;
  }

  withFieldEvidence(companyEvidenceService, sources = [], options = {}) {
    this.entry.fieldEvidence = companyEvidenceService?.buildFieldEvidence && (options.type || this.entry.type) === "公司"
      ? companyEvidenceService.buildFieldEvidence(this.entry, sources)
      : (options.fallback || this.entry.fieldEvidence || []);
    return this;
  }

  withClaims() {
    attachEntryClaims(this.entry);
    return this;
  }

  withCompanyAliases(aliasMerger = mergePublishedCompanyAliases) {
    this.entry.companyAliases = aliasMerger(this.entry);
    return this;
  }

  withCreatedAt(createdAt = this.now()) {
    this.entry.createdAt = createdAt;
    return this;
  }

  withIngestedAt(ingestedAt = this.entry.createdAt || this.now()) {
    this.entry.ingestedAt = ingestedAt;
    return this;
  }

  withUpdatedAt(updatedAt = this.now()) {
    this.entry.updatedAt = updatedAt;
    return this;
  }

  withLifecycleTimestamps({ createdAt, ingestedAt, updatedAt } = {}) {
    if (createdAt !== undefined) this.entry.createdAt = createdAt;
    if (ingestedAt !== undefined) this.entry.ingestedAt = ingestedAt;
    if (updatedAt !== undefined) this.entry.updatedAt = updatedAt;
    return this;
  }

  withTimeline(timeline = []) {
    this.entry.timeline = Array.isArray(timeline) ? timeline : [];
    return this;
  }

  withVersion(version = {}, options = {}) {
    const versions = Array.isArray(this.entry.versions) ? this.entry.versions : [];
    this.entry.versions = options.prepend ? [version, ...versions] : [...versions, version];
    return this;
  }

  assign(fields = {}) {
    Object.assign(this.entry, fields || {});
    return this;
  }

  build(options = {}) {
    if (options.validate !== false) this.validate();
    return options.freeze ? Object.freeze({ ...this.entry }) : this.entry;
  }

  validate() {
    if (!String(this.entry.title || "").trim()) throw new Error("Entry title is required");
    if (!String(this.entry.type || "").trim()) throw new Error("Entry type is required");
  }
}

function uniqueDefined(values = []) {
  return Array.from(new Set((values || []).filter(Boolean)));
}

function clonePlainObject(value = {}) {
  return JSON.parse(JSON.stringify(value || {}));
}

module.exports = {
  EntryBuilder
};
