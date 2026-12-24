"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  createUsCompanyFundingParticipantRepairService
} = require("../us-company/funding/funding-participant-repair-service.js");

function reviewedCompany() {
  const sourceRef = { url: "https://techcrunch.com/fish-audio", sourceTrust: "reviewed_source" };
  return {
    id: "us_fish_audio",
    title: "Fish Audio",
    fundingEvents: [{
      id: "fish_seed_2026",
      round: "Seed",
      amount: "$52M",
      participantReviewStatus: "reviewed",
      equityInvestors: [
        { name: "Coreline Ventures", role: "lead", financingRole: "equity_investor", sourceRefs: [sourceRef] },
        { name: "Capital Today", role: "lead", financingRole: "equity_investor", sourceRefs: [sourceRef] }
      ],
      fieldEvidence: {
        equityInvestors: {
          status: "accepted",
          confidence: 0.98,
          sourceRefs: [sourceRef],
          projectionEligible: true
        }
      }
    }],
    sections: { 公司简介: "Fish Audio 是一家语音 AI 公司。" }
  };
}

test("US funding participant repair previews by default and atomically versions an explicit write", async () => {
  const current = { ...reviewedCompany(), fundingEvents: [{ ...reviewedCompany().fundingEvents[0], participantReviewStatus: "unresolved" }] };
  let writePayload = null;
  const service = createUsCompanyFundingParticipantRepairService({
    now: () => "2026-08-02T00:00:00.000Z",
    store: {
      readUsCompanyById: async () => current,
      readUsCompanySources: async () => [{ url: "https://techcrunch.com/fish-audio", text: "Fish Audio funding evidence body." }],
      commitUsCompanyFundingParticipantRepair: async (payload) => {
        writePayload = payload;
        return { ok: true, versionId: "us_fish_audio:version_2" };
      }
    },
    reviewService: {
      reviewCandidate: async () => Result.ok({
        status: "reviewed",
        candidate: reviewedCompany(),
        reviewedEventIds: ["fish_seed_2026"],
        unresolvedEventIds: []
      })
    }
  });

  const preview = await service.repairCompany({ companyId: "us_fish_audio" });
  assert.equal(preview.ok, true);
  assert.equal(preview.status, "dry_run");
  assert.equal(preview.written, false);
  assert.equal(writePayload, null);
  assert.match(preview.next.sections.本轮融资, /Coreline Ventures、Capital Today/);

  const applied = await service.repairCompany({ companyId: "us_fish_audio", execute: true });
  assert.equal(applied.ok, true);
  assert.equal(applied.status, "written");
  assert.equal(applied.versionId, "us_fish_audio:version_2");
  assert.equal(writePayload.company.id, "us_fish_audio");
  assert.equal(writePayload.fundingBundle.projection.schemaVersion, 3);
  assert.equal(writePayload.version.source, "us_company_funding_participant_repair");
});

test("US funding participant repair preserves the old record when review remains unresolved", async () => {
  let wrote = false;
  const current = reviewedCompany();
  const service = createUsCompanyFundingParticipantRepairService({
    store: {
      readUsCompanyById: async () => current,
      readUsCompanySources: async () => [],
      commitUsCompanyFundingParticipantRepair: async () => {
        wrote = true;
        return { ok: true };
      }
    },
    reviewService: {
      reviewCandidate: async () => Result.ok({
        status: "partial",
        candidate: current,
        unresolvedEventIds: ["fish_seed_2026"]
      })
    }
  });

  const result = await service.repairCompany({ companyId: "us_fish_audio", execute: true });

  assert.equal(result.ok, true);
  assert.equal(result.status, "blocked");
  assert.equal(result.written, false);
  assert.equal(result.retained, current);
  assert.equal(wrote, false);
});
