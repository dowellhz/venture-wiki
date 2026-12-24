"use strict";

const { PipelineStep } = require("../shared/pipeline.js");
const { Result } = require("../shared/result.js");

class ApprovalIdentityResolutionStep extends PipelineStep {
  constructor({ resolveEntityBeforeCreate = null } = {}) {
    super("approval-identity-resolution");
    this.resolveEntityBeforeCreate = resolveEntityBeforeCreate;
  }

  async process(context) {
    if (!isIdentityEntryType(context.type)) return context;
    const existing = findExistingEntry(context);
    if (existing) return { ...context, identityExistingEntry: existing };
    if (typeof this.resolveEntityBeforeCreate !== "function") return context;

    const resolution = await this.resolveEntityBeforeCreate(buildResolutionRequest(context));
    if (!resolution?.ok) {
      return stopForIdentity(context, resolution?.error || "实体身份解析不可用", {
        code: resolution?.code || "IDENTITY_RESOLUTION_FAILED",
        resolution
      });
    }
    if (resolution.allowCreate) return { ...context, identityResolution: resolution };
    if (resolution.matchedIdentityId) {
      const candidate = (resolution.candidates || []).find(
        (item) => item.identityId === resolution.matchedIdentityId
      );
      const matched = candidate?.canonicalResourceType === "wiki_entry"
        ? context.repo.findEntryById(candidate.canonicalResourceId)
        : null;
      if (matched) {
        return { ...context, identityResolution: resolution, identityExistingEntry: matched };
      }
    }
    return stopForIdentity(context, resolution.decision?.reason || "实体身份需要人工核验", {
      code: resolution.requiresManualReview
        ? "IDENTITY_MANUAL_REVIEW_REQUIRED"
        : "IDENTITY_CREATION_BLOCKED",
      resolution
    });
  }
}

function buildResolutionRequest(context = {}) {
  const draft = context.normalizedDraft || context.draft || {};
  const sourceIds = Array.isArray(draft.sourceIds)
    ? draft.sourceIds
    : (Array.isArray(context.draft?.sourceIds) ? context.draft.sourceIds : []);
  return {
    entityType: context.type === "公司" ? "company" : "person",
    name: context.title,
    aliases: collectEntryAliases(draft),
    scopeKey: context.type === "公司" ? "cn:entry-candidate" : "resource:entry-candidate",
    subjectType: "entry_draft",
    subjectId: String(context.draft?.id || draft.id || ""),
    subjectRevision: resolveDraftRevision(context.draft || draft),
    record: draft,
    evidence: {
      sourceIds,
      entryType: context.type
    }
  };
}

function collectEntryAliases(draft = {}) {
  return Array.from(new Set([
    ...(draft.aliases || []),
    ...(draft.companyAliases || []),
    ...(draft.personProfile?.aliases || [])
  ].map((value) => String(value || "").trim()).filter(Boolean)));
}

function findExistingEntry(context = {}) {
  if (context.type === "公司") {
    return context.repo.findCompanyEntryByNameOrAlias({
      ...context.normalizedDraft,
      title: context.title,
      companyAliases: context.normalizedDraft?.companyAliases || []
    });
  }
  return context.repo.findEntryByTitleAndType(context.title, context.type);
}

function resolveDraftRevision(draft = {}) {
  return String(
    draft.draftRevision
    || draft.contentHash
    || draft.updatedAt
    || draft.createdAt
    || `unversioned:${draft.id || "draft"}`
  );
}

function stopForIdentity(context, error, payload = {}) {
  return {
    ...context,
    shouldStop: true,
    result: Result.fail(error, {
      ...payload,
      state: context.state,
      draftId: context.draft?.id || "",
      contentRetained: true
    })
  };
}

function isIdentityEntryType(type) {
  return type === "公司" || type === "人物";
}

module.exports = {
  ApprovalIdentityResolutionStep,
  buildResolutionRequest,
  collectEntryAliases,
  findExistingEntry,
  resolveDraftRevision
};
