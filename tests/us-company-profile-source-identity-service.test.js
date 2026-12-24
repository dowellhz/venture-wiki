"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  evaluateProfileSourceIdentity,
  significantDescriptorTokens
} = require("../us-company/profile-source-identity-service.js");

const company = {
  nameEn: "Othello",
  website: "https://www.othello.ai",
  oneLinerEn: "AI sales coaching platform that provides real-time in-call guidance.",
  founders: ["Jared Zelman"],
  fundingAmount: "$6.85M"
};

test("US profile source identity accepts the official domain and corroborated external evidence", () => {
  const official = evaluateProfileSourceIdentity(company, {
    url: "https://www.othello.ai/about",
    title: "Othello",
    rawText: "Othello provides real-time mission control for sales calls."
  });
  const external = evaluateProfileSourceIdentity(company, {
    url: "https://news.example/othello",
    title: "Othello raises funding",
    rawText: "Othello is a sales coaching platform founded by Jared Zelman and raised $6.85M."
  });

  assert.equal(official.decision, "accepted");
  assert.equal(official.reasonCode, "official_domain_match");
  assert.equal(external.decision, "accepted");
  assert.equal(external.reasonCode, "semantic_entity_match");
});

test("US profile source identity withholds same-name literature and game pages", () => {
  const literature = evaluateProfileSourceIdentity(company, {
    url: "https://en.wikipedia.org/wiki/Othello",
    title: "Othello",
    rawText: "Othello is a tragedy written by William Shakespeare."
  });
  const game = evaluateProfileSourceIdentity(company, {
    url: "https://www.eothello.com",
    title: "Othello board game",
    rawText: "Play Othello online against other board game players."
  });

  assert.equal(literature.decision, "unknown");
  assert.equal(literature.reasonCode, "insufficient_identity_corroboration");
  assert.equal(game.decision, "unknown");
});

test("US profile source identity honors a high-confidence structured mismatch", () => {
  const result = evaluateProfileSourceIdentity(company, {
    url: "https://news.example/othello",
    title: "Othello",
    rawText: "Othello sales coaching platform.",
    sourceIdentityAssessment: {
      sameEntity: false,
      confidence: 0.95,
      reason: "The page concerns another operating company."
    }
  });

  assert.equal(result.decision, "rejected");
  assert.equal(result.reasonCode, "explicit_entity_mismatch");
});

test("US profile source identity removes generic descriptor words before corroboration", () => {
  assert.deepEqual(
    significantDescriptorTokens("AI sales coaching platform and automation software"),
    ["sales", "coaching"]
  );
});
