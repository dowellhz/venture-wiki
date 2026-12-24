"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createMeetingSumDataVerificationService,
  sourceIndependenceKey
} = require("../meeting-sum/meeting-sum-data-verification-service.js");

function claim(id, value, sourceRef, patch = {}) {
  return {
    id,
    text: `2025 年收入 ${value} 万元`,
    subjectId: "星河科技",
    domain: "financials",
    metric: "revenue",
    value,
    unit: "万元",
    currency: "CNY",
    period: "2025",
    sourceRefs: [sourceRef],
    claimType: "reported",
    verificationStatus: "unverified",
    ...patch
  };
}

test("meeting-sum data verification treats repeated company channels as one source family", () => {
  const service = createMeetingSumDataVerificationService();
  const result = service.verify({
    claims: [
      claim("c1", 3000, "pdf"),
      claim("c2", 3000, "official")
    ],
    sources: [
      { id: "pdf", sourceType: "user_pdf" },
      { id: "official", sourceType: "company_official" }
    ]
  });

  assert.ok(result.claims.every((item) => item.verificationStatus === "source_consistent"));
  assert.ok(result.claims.every((item) => item.claimType === "reported"));
});

test("meeting-sum data verification does not classify peer-company official sources as target-company channels", () => {
  assert.equal(sourceIndependenceKey({
    sourceType: "company_official",
    independenceKey: "target.example"
  }), "target_company");
  assert.equal(sourceIndependenceKey({
    sourceType: "company_official",
    relationToTarget: "peer_company",
    independenceKey: "peer.example"
  }), "peer.example");
});

test("meeting-sum data verification cross-supports the same metric from an independent source", () => {
  const service = createMeetingSumDataVerificationService();
  const result = service.verify({
    claims: [
      claim("c1", 3000, "pdf"),
      claim("c2", 3000, "investor")
    ],
    sources: [
      { id: "pdf", sourceType: "user_pdf" },
      { id: "investor", sourceType: "investor", independenceKey: "investor.example" }
    ]
  });

  assert.ok(result.claims.every((item) => item.verificationStatus === "cross_supported"));
  assert.ok(result.claims.every((item) => item.sourceRefs.length === 2));
});

test("meeting-sum data verification isolates conflicting values instead of selecting one", () => {
  const service = createMeetingSumDataVerificationService();
  const result = service.verify({
    claims: [
      claim("c1", 3000, "pdf"),
      claim("c2", 5000, "media")
    ],
    sources: [
      { id: "pdf", sourceType: "user_pdf" },
      { id: "media", sourceType: "media", independenceKey: "media.example" }
    ]
  });

  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].severity, "high");
  assert.ok(result.claims.every((item) => item.verificationStatus === "conflicted"));
  assert.ok(result.claims.every((item) => item.claimType === "conflict"));
});

test("meeting-sum authoritative status is limited to the recorded domain", () => {
  const service = createMeetingSumDataVerificationService();
  const result = service.verify({
    claims: [claim("c1", 3000, "registry")],
    sources: [{
      id: "registry",
      sourceType: "registry",
      authoritativeFor: ["companyBasic"]
    }]
  });

  assert.equal(result.claims[0].verificationStatus, "unverified");
});
