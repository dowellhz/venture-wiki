"use strict";

const { Result } = require("../../shared/result.js");
const { buildUsCompanyRecord } = require("../profile-builder.js");
const { buildUsCompanyVersionSnapshot } = require("./funding-version-service.js");

function createUsCompanyFundingParticipantRepairService({
  store = null,
  reviewService = null,
  appendAuditEvent = async () => {},
  now = () => new Date().toISOString()
} = {}) {
  async function repairCompany({
    companyId = "",
    execute = false,
    actor = "US company funding participant repair",
    context = {},
    companyProfileV2Options = {}
  } = {}) {
    const id = String(companyId || "").trim();
    if (!id) return Result.fail("US company id required");
    if (!store?.readUsCompanyById || !store?.readUsCompanySources) {
      return Result.fail("US company repair store required");
    }
    if (!reviewService?.reviewCandidate) {
      return Result.fail("US company funding participant review service required");
    }
    const company = await store.readUsCompanyById(id);
    if (!company) return Result.fail(`US company not found: ${id}`);
    const sources = await store.readUsCompanySources(id);
    const review = await reviewService.reviewCandidate(company, {
      sources,
      context: { ...context, actor }
    });
    const reviewedCompany = review.candidate || company;
    const blocked = ["failed", "not_configured", "partial"].includes(review.status);
    if (blocked) {
      return Result.ok({
        status: "blocked",
        companyId: id,
        written: false,
        reviewStatus: review.status,
        unresolvedEventIds: review.unresolvedEventIds || [],
        retained: reviewedCompany
      });
    }
    if (review.status === "not_required") {
      return Result.ok({ status: "clean", companyId: id, written: false, reviewStatus: review.status });
    }

    const updatedAt = now();
    const next = buildUsCompanyRecord(reviewedCompany, {
      companyId: id,
      now: updatedAt,
      sources,
      companyProfileV2Options
    });
    const preview = {
      status: execute ? "ready_to_write" : "dry_run",
      companyId: id,
      title: next.title || next.nameEn || "",
      written: false,
      reviewStatus: review.status,
      reviewedEventIds: review.reviewedEventIds || [],
      beforeRevision: company.fundingProjection?.sourceRevision || "",
      afterRevision: next.fundingProjection?.sourceRevision || "",
      next
    };
    if (!execute) return Result.ok(preview);
    if (!store.commitUsCompanyFundingParticipantRepair) {
      return Result.fail("US company atomic funding repair store required", preview);
    }
    const write = await store.commitUsCompanyFundingParticipantRepair({
      company: next,
      fundingBundle: {
        claims: next.fundingClaims || [],
        canonicalEvents: next.canonicalFundingEvents || [],
        projection: next.fundingProjection || null
      },
      version: {
        snapshot: buildUsCompanyVersionSnapshot(company),
        reason: "US 公司融资参与方语义复核前快照",
        actor,
        source: "us_company_funding_participant_repair",
        createdAt: updatedAt
      },
      meta: {
        companyId: id,
        updatedAt,
        status: next.status || "已发布"
      }
    });
    if (!write?.ok) return Result.fail(write?.error || "US company funding participant repair failed", preview);
    await appendAuditEvent("us_company.funding_participant_repair.applied", {
      actor,
      companyId: id,
      companyName: next.title || next.nameEn || "",
      versionId: write.versionId || "",
      reviewedEventIds: review.reviewedEventIds || [],
      beforeRevision: preview.beforeRevision,
      afterRevision: preview.afterRevision
    }).catch(() => {});
    return Result.ok({
      ...preview,
      status: "written",
      written: true,
      versionId: write.versionId || ""
    });
  }

  return { repairCompany };
}

module.exports = { createUsCompanyFundingParticipantRepairService };
