const { findExistingEntryForDraft } = require("./ingest-utils.js");

function createIngestDraftApprovalService({
  autoApproveDraft = null,
  autoLintState = null,
  enqueueAutoLintJob = null,
  deferCompanyDirectoryClassificationUntilCommitted = false,
  deferPublicationEffectsUntilCommitted = false,
  prepareApprovalState = async (state) => state
}) {
  async function approveGeneratedDraft(state, draft, options = {}, context = {}) {
    if (!autoApproveDraft || options.autoApprove === false) return null;
    await prepareApprovalState(state, draft);
    const existingBeforeApproval = findExistingEntryForDraft(state, draft);
    const approval = await autoApproveDraft({
      state,
      draftId: draft.id,
      reviewer: options.reviewer || options.uploader || options.actor || "自动确认",
      autoApproved: true,
      bypassQualityGate: options.bypassQualityGate === true,
      qualityProfile: resolveApprovalQualityProfile(options),
      versionReason: options.versionReason || (existingBeforeApproval ? "入库更新条目" : "入库发布初版"),
      versionSource: options.versionSource || "ingest"
    }, {
      executionContext: context,
      deferPublicationEffectsUntilCommitted,
      deferCompanyDirectoryClassificationUntilCommitted:
        deferCompanyDirectoryClassificationUntilCommitted === true
    });
    if (approval?.ok) {
      approval.lint = await runPostApprovalLint({
        state,
        draft,
        approval,
        options,
        autoLintState,
        enqueueAutoLintJob
      });
    }
    return approval
      ? { ...approval, updatedExisting: Boolean(approval.updatedExisting || existingBeforeApproval) }
      : approval;
  }

  return { approveGeneratedDraft };
}

async function runPostApprovalLint({
  state,
  draft,
  approval,
  options = {},
  autoLintState = null,
  enqueueAutoLintJob = null
} = {}) {
  if (typeof enqueueAutoLintJob === "function") {
    try {
      return await enqueueAutoLintJob({ state, draft, approval, options });
    } catch (error) {
      return {
        ok: false,
        async: true,
        error: error?.message || String(error)
      };
    }
  }
  if (!autoLintState) return null;
  const actor = options.uploader || options.actor || "自动入库清洗";
  const firstPass = await autoLintState({
    state,
    actor,
    autoApply: true
  });
  const verifyPass = await autoLintState({
    state,
    actor: `${actor}复检`,
    autoApply: true
  });
  return {
    ...verifyPass,
    firstPass,
    verifyPass,
    passes: [firstPass, verifyPass]
  };
}

function resolveApprovalQualityProfile(options = {}) {
  if (options.qualityProfile) return options.qualityProfile;
  if (options.channel === "融资雷达" || options.uploader === "融资雷达后台" || options.jobOrigin === "financing_radar") return "financing_radar";
  if (isUsCompanyRadarOptions(options)) return "us_company_radar";
  return "";
}

function isUsCompanyRadarOptions(options = {}) {
  if (String(options.sourceType || "").trim() === "US公司雷达") return true;
  if (String(options.sourceType || "").trim() === "US雷达") return true;
  if (String(options.channel || "").trim() === "US公司雷达") return true;
  if (String(options.channel || "").trim() === "US雷达") return true;
  if (String(options.uploader || "").trim() === "US radar") return true;
  if (String(options.uploader || "").trim() === "US雷达后台") return true;
  if (String(options.jobOrigin || "").trim() === "us_company_radar") return true;
  if (String(options.origin || "").trim() === "us_company_radar") return true;
  return false;
}

module.exports = {
  createIngestDraftApprovalService,
  runPostApprovalLint,
  resolveApprovalQualityProfile,
  isUsCompanyRadarOptions
};
