"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { Result } = require("../shared/result.js");
const {
  buildFundingEvidencePages,
  createUsCompanyFundingParticipantReviewService,
  stabilizeFundingEventIds
} = require("../us-company/funding/funding-participant-review-service.js");
const { createUsCompanyIngestService } = require("../us-company/ingest-service.js");

function fishAudioCandidate() {
  return {
    id: "us_fish_audio",
    title: "Fish Audio",
    fundingEvents: [{
      id: "fish_seed_2026",
      round: "Seed",
      amount: "$52M",
      equityInvestors: [
        { name: "Coreline Ventures", role: "lead", financingRole: "equity_investor" },
        { name: "Capital Today", role: "lead", financingRole: "equity_investor" },
        { name: "359 Capital", role: "participant", financingRole: "equity_investor" }
      ],
      participantReviewStatus: "unresolved"
    }],
    sourceMaterials: [{
      url: "https://techcrunch.com/fish-audio",
      title: "Fish Audio raises $52M",
      text: "Fish Audio raised $52 million in a seed round led by Coreline Ventures and Capital Today, with participation from 359 Capital."
    }]
  };
}

test("US funding participant review promotes Fish Audio investors only after reviewed evidence", async () => {
  let receivedPages = [];
  const audits = [];
  const service = createUsCompanyFundingParticipantReviewService({
    now: () => "2026-08-02T00:00:00.000Z",
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    reviewCompanyFunding: async (_company, events, pages) => {
      receivedPages = pages;
      return Result.ok({
        reviews: [{
          eventId: events[0].id,
          decision: "accept",
          event: {
            ...events[0],
            participantReviewStatus: "reviewed",
            investorReviewStatus: "reviewed",
            equityInvestors: events[0].equityInvestors.map((investor) => ({
              ...investor,
              status: "accepted",
              confidence: 0.98,
              evidenceText: "led by Coreline Ventures and Capital Today, with participation from 359 Capital",
              sourceRefs: [{ url: pages[0].url, sourceTrust: "reviewed_source" }]
            })),
            fieldEvidence: {
              equityInvestors: {
                status: "accepted",
                confidence: 0.98,
                sourceRefs: [{ url: pages[0].url, sourceTrust: "reviewed_source" }],
                projectionEligible: true
              }
            }
          }
        }]
      });
    }
  });

  const result = await service.reviewCandidate(fishAudioCandidate());

  assert.equal(result.ok, true);
  assert.equal(result.status, "reviewed");
  assert.equal(receivedPages.length, 1);
  assert.equal(receivedPages[0].url, "https://techcrunch.com/fish-audio");
  assert.equal(result.candidate.fundingEvents[0].participantReviewStatus, "reviewed");
  assert.deepEqual(result.candidate.fundingEvents[0].equityInvestors.map((item) => [item.name, item.role]), [
    ["Coreline Ventures", "lead"],
    ["Capital Today", "lead"],
    ["359 Capital", "participant"]
  ]);
  assert.equal(result.candidate.fundingParticipantReview.status, "reviewed");
  assert.equal(audits[0].type, "us_company.funding_participant_review.completed");
});

test("US funding participant review failure retains the candidate and unresolved facts for retry", async () => {
  const candidate = fishAudioCandidate();
  const service = createUsCompanyFundingParticipantReviewService({
    now: () => "2026-08-02T00:00:00.000Z",
    reviewCompanyFunding: async () => Result.fail("model unavailable")
  });

  const result = await service.reviewCandidate(candidate);

  assert.equal(result.ok, true);
  assert.equal(result.status, "failed");
  assert.deepEqual(result.candidate.fundingEvents, candidate.fundingEvents);
  assert.deepEqual(result.unresolvedEventIds, ["fish_seed_2026"]);
  assert.equal(result.candidate.fundingParticipantReview.reason, "model unavailable");
});

test("US funding participant review keeps an event unresolved when its participant field is unresolved", async () => {
  const candidate = fishAudioCandidate();
  const service = createUsCompanyFundingParticipantReviewService({
    reviewCompanyFunding: async (_company, events) => Result.ok({
      reviews: [{
        eventId: events[0].id,
        decision: "repair",
        event: {
          ...events[0],
          reviewStatus: "reviewed",
          participantReviewStatus: "unresolved",
          investorReviewStatus: "unresolved"
        }
      }]
    })
  });

  const result = await service.reviewCandidate(candidate);

  assert.equal(result.status, "partial");
  assert.deepEqual(result.reviewedEventIds, []);
  assert.deepEqual(result.unresolvedEventIds, ["fish_seed_2026"]);
  assert.deepEqual(result.candidate.fundingEvents, candidate.fundingEvents);
});

test("US funding evidence pages prefer the longest stored body for the same URL", () => {
  const pages = buildFundingEvidencePages({
    sourceMaterials: [{ url: "https://example.com/a?ref=radar", text: "short source body with enough text" }]
  }, [{
    url: "https://example.com/a",
    data: { rawMarkdown: "longer source body with enough text and exact financing evidence" }
  }]);

  assert.equal(pages.length, 1);
  assert.match(pages[0].text, /exact financing evidence/);
});

test("US funding participant review assigns deterministic ids to legacy events before model review", async () => {
  const candidate = fishAudioCandidate();
  delete candidate.fundingEvents[0].id;
  let reviewedEventId = "";
  const service = createUsCompanyFundingParticipantReviewService({
    reviewCompanyFunding: async (_company, events) => {
      reviewedEventId = events[0].id;
      return Result.ok({ reviews: [{ eventId: reviewedEventId, decision: "reject", event: null }] });
    }
  });

  const first = stabilizeFundingEventIds(candidate)[0].id;
  const second = stabilizeFundingEventIds(candidate)[0].id;
  const result = await service.reviewCandidate(candidate);

  assert.match(first, /^funding_event_[a-f0-9]+$/);
  assert.equal(second, first);
  assert.equal(reviewedEventId, first);
  assert.deepEqual(result.reviewedEventIds, [first]);
  assert.equal(result.status, "reviewed");
});

test("US ingest projects reviewed Fish Audio leads into the website financing section", async () => {
  let storedCompany = null;
  const reviewService = createUsCompanyFundingParticipantReviewService({
    reviewCompanyFunding: async (_company, events, pages) => Result.ok({
      reviews: [{
        eventId: events[0].id,
        decision: "accept",
        event: {
          ...events[0],
          participantReviewStatus: "reviewed",
          investorReviewStatus: "reviewed",
          equityInvestors: events[0].equityInvestors.map((investor) => ({
            ...investor,
            status: "accepted",
            confidence: 0.98,
            sourceRefs: [{ url: pages[0].url, sourceTrust: "reviewed_source" }]
          })),
          fieldEvidence: {
            equityInvestors: {
              status: "accepted",
              confidence: 0.98,
              sourceRefs: [{ url: pages[0].url, sourceTrust: "reviewed_source" }],
              projectionEligible: true
            }
          }
        }
      }]
    })
  });
  const ingestService = createUsCompanyIngestService({
    runPublishPipeline: require("./helpers/us-company-publish-pipeline.js").runPublishPipeline,
    fundingParticipantReviewService: reviewService,
    profileService: {
      enhanceCandidateProfile: async (candidate) => ({
        ...candidate,
        sections: { ...(candidate.sections || {}), 公司简介: "Fish Audio 是一家语音 AI 公司。" }
      })
    },
    usCompanyStore: {
      commitUsCompanyPublish: async ({ company }) => {
        storedCompany = company;
        return { ok: true, companyId: company.id, sources: 1, versions: 1 };
      }
    }
  });

  const result = await ingestService.publishCandidate(fishAudioCandidate(), {
    actor: "test",
    updatedAt: "2026-08-02T00:00:00.000Z"
  });

  assert.equal(result.ok, true);
  assert.match(storedCompany.sections.本轮融资, /投资方：Coreline Ventures、Capital Today、359 Capital/);
  assert.equal(
    storedCompany.formattedSections.本轮融资.rounds[0].investors,
    "Coreline Ventures、Capital Today、359 Capital"
  );
  assert.deepEqual(
    storedCompany.formattedSections.本轮融资.rounds[0].equityInvestorEntities.map((item) => [item.name, item.role]),
    [["Coreline Ventures", "lead"], ["Capital Today", "lead"], ["359 Capital", "participant"]]
  );
});
