"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Result } = require("../shared/result.js");
const {
  collectProspectusCompanyIdentityCandidates,
  extractProspectusCompanyIdentity
} = require("../industry-prospectus/prospectus-company-identity-service.js");
const {
  createProspectusCompanyIdentityResolutionService
} = require("../industry-prospectus/prospectus-company-identity-resolution-service.js");
const { createProspectusParserService } = require("../industry-prospectus/prospectus-parser-service.js");

test("SmartMore cover selects Inc. issuer instead of Cayman registration boilerplate", () => {
  const pages = [{
    page: 1,
    text: [
      "SmartMore Inc.",
      "於開曼群島註冊成立的有限公司",
      "本文件為草擬本"
    ].join("\n")
  }];

  const identity = extractProspectusCompanyIdentity(
    pages,
    "",
    "於開曼群島註冊成立的有限公司"
  );

  assert.equal(identity.companyName, "SmartMore Inc.");
  assert.equal(identity.companySearchName, "SmartMore");
  assert.equal(identity.englishLegalName, "SmartMore Inc.");
  assert.equal(identity.companyAliases.includes("於開曼群島註冊成立的有限公司"), false);
  assert.equal(identity.identityConfidence, "high");
});

test("registration descriptions never become issuer candidates", () => {
  const text = [
    "於開曼群島註冊成立的有限公司",
    "於中華人民共和國註冊成立的股份有限公司",
    "an exempted company incorporated in the Cayman Islands with limited liability"
  ].join("\n");

  assert.deepEqual(collectProspectusCompanyIdentityCandidates(text), []);
  assert.equal(extractProspectusCompanyIdentity([{ page: 1, text }]).companyName, "");
});

test("issuer candidates cover common English legal suffixes", () => {
  const candidates = collectProspectusCompanyIdentityCandidates([
    "Alpha Robotics Corporation",
    "Beta Vision Corp.",
    "Gamma Systems PLC"
  ].join("\n"));

  assert.deepEqual(candidates.map((candidate) => candidate.name).sort(), [
    "Alpha Robotics Corporation",
    "Beta Vision Corp.",
    "Gamma Systems PLC"
  ].sort());
});

test("structured identity resolution accepts only names grounded in a cover quote", async () => {
  const service = createProspectusCompanyIdentityResolutionService({
    structuredJsonModelService: {
      generateJson: async () => Result.ok({
        value: {
          companyName: "思謀科技",
          chineseLegalName: "",
          englishLegalName: "SmartMore Inc.",
          companyAliases: ["思謀科技", "SmartMore Inc."],
          selectedQuote: "思謀科技 SmartMore Inc.",
          confidence: "high",
          reason: "封面主标题"
        },
        model: "mock"
      })
    }
  });

  const result = await service.resolveIdentity({
    pages: [{
      page: 1,
      text: "思謀科技 SmartMore Inc.\n於開曼群島註冊成立的有限公司"
    }],
    submittedName: "",
    contentFallbackName: "於開曼群島註冊成立的有限公司",
    prospectusId: "prospectus_smartmore"
  });

  assert.equal(result.ok, true);
  assert.equal(result.identity.companyName, "思謀科技");
  assert.equal(result.identity.englishLegalName, "SmartMore Inc.");
  assert.equal(result.identity.companyAliases.includes("於開曼群島註冊成立的有限公司"), false);
  assert.equal(result.identity.identityResolution.method, "structured_model_verified");
});

test("hallucinated model identity falls back to a valid deterministic cover issuer", async () => {
  const audits = [];
  const service = createProspectusCompanyIdentityResolutionService({
    structuredJsonModelService: {
      generateJson: async () => Result.ok({
        value: {
          companyName: "另一家公司",
          selectedQuote: "另一家公司",
          confidence: "high"
        }
      })
    },
    appendAuditEvent: async (event) => audits.push(event)
  });

  const result = await service.resolveIdentity({
    pages: [{ page: 1, text: "SmartMore Inc.\n於開曼群島註冊成立的有限公司" }],
    prospectusId: "prospectus_smartmore"
  });

  assert.equal(result.ok, true);
  assert.equal(result.identity.companyName, "SmartMore Inc.");
  assert.equal(result.identity.identityResolution.method, "deterministic_fallback");
  assert.match(result.warning, /封面原文/);
  assert.equal(audits.length, 1);
});

test("parser blocks a filing whose only company-like phrase is registration boilerplate", async () => {
  const page = "於開曼群島註冊成立的有限公司\n風險因素與財務資料\n".repeat(900);
  const markdown = Array.from({ length: 12 }, (_, index) => `## Page ${index + 1}\n\n${page}`).join("\n");
  const parser = createProspectusParserService({
    documentExtractionService: {
      extractFile: async () => Result.ok({
        markdown,
        pageCount: 12,
        engine: "pdf-parse"
      })
    }
  });

  const result = await parser.parseProspectus({
    filename: "filing_c.pdf",
    dataBase64: "pdf"
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, "prospectus_company_identity_unresolved");
  assert.equal(result.metadata.companyName, "");
});
