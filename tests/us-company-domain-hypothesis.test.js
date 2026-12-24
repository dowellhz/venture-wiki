"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildCompanyDomainSlug,
  buildUsCompanyDomainHypothesisPages
} = require("../crawler/us-company-domain-hypothesis.js");

test("US company domain hypotheses strip generic suffixes without asserting identity", () => {
  assert.equal(buildCompanyDomainSlug("MagicSchool AI"), "magicschool");
  assert.equal(buildCompanyDomainSlug("Aseon Labs"), "aseon");
  assert.equal(buildCompanyDomainSlug("General Intuition"), "generalintuition");
  assert.equal(buildCompanyDomainSlug("xAI"), "xai");
  assert.equal(buildCompanyDomainSlug("1234"), "");
  assert.equal(buildCompanyDomainSlug("AI"), "");

  const pages = buildUsCompanyDomainHypothesisPages("MagicSchool AI");
  assert.deepEqual(pages.map((page) => page.url), [
    "https://magicschool.ai/",
    "https://magicschool.com/"
  ]);
  assert.equal(pages.every((page) => page.sourceAcquisitionStatus === "unverified_domain_hypothesis"), true);
  assert.equal(pages.every((page) => page.section === "company_profile"), true);
});

test("US company domain hypotheses reject unusable non-domain subjects", () => {
  assert.deepEqual(buildUsCompanyDomainHypothesisPages(""), []);
  assert.deepEqual(buildUsCompanyDomainHypothesisPages("公司"), []);
  assert.deepEqual(buildUsCompanyDomainHypothesisPages("a".repeat(49)), []);
});
