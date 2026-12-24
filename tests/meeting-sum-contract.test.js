"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  REPORT_SECTION_KEYS,
  isReportItemCompositionAllowed,
  normalizeClaim,
  normalizeMeetingSumRequest,
  normalizeReportSections,
  validateMeetingSumRequest
} = require("../meeting-sum/meeting-sum-contract.js");
const {
  canTransitionMeetingSumReport,
  transitionMeetingSumReport
} = require("../meeting-sum/meeting-sum-state-machine.js");

test("meeting-sum request accepts one uploaded PDF and derives a stable request id", () => {
  const input = {
    filename: "星河科技会议纪要.pdf",
    mime: "application/pdf",
    dataBase64: Buffer.from("same-pdf").toString("base64"),
    companyName: "星河科技"
  };
  const one = normalizeMeetingSumRequest(input, { now: () => "2026-07-29T00:00:00.000Z" });
  const two = normalizeMeetingSumRequest(input, { now: () => "2026-07-30T00:00:00.000Z" });

  assert.equal(one.requestId, two.requestId);
  assert.deepEqual(validateMeetingSumRequest(one), []);
});

test("meeting-sum request rejects non-PDF and missing content", () => {
  const request = normalizeMeetingSumRequest({ filename: "notes.docx" });
  assert.deepEqual(validateMeetingSumRequest(request), [
    "meeting-sum only accepts PDF input",
    "PDF data or stagedPath is required"
  ]);
});

test("meeting-sum claim keeps absent metric context empty instead of guessing", () => {
  const claim = normalizeClaim({
    text: "公司称收入增长较快",
    domain: "financials",
    value: "",
    currency: "人民币",
    period: ""
  });

  assert.equal(claim.value, null);
  assert.equal(claim.currency, "");
  assert.equal(claim.period, "");
  assert.equal(claim.verificationStatus, "unverified");
});

test("meeting-sum claim preserves AI-extracted product, technology and peer business-model context", () => {
  const claim = normalizeClaim({
    text: "同类公司按私有化部署收取软件许可费",
    domain: "businessModel",
    subjectId: "同行科技",
    claimCategory: "peer_business_model",
    productName: "推理引擎",
    technologyName: "XLM",
    technologyType: "inference_engine",
    relatedEntities: ["MindIE", "SGLang"],
    comparisonTarget: "MindIE",
    businessModelType: "软件许可",
    peerCompany: "同行科技",
    industryScope: "大模型推理引擎"
  });

  assert.equal(claim.claimCategory, "peer_business_model");
  assert.equal(claim.technologyType, "inference_engine");
  assert.deepEqual(claim.relatedEntities, ["MindIE", "SGLang"]);
  assert.equal(claim.peerCompany, "同行科技");
  assert.equal(claim.businessModelType, "软件许可");
});

test("meeting-sum report sections keep stable keys and no placeholder content", () => {
  const sections = normalizeReportSections({ leadership: [], technology: null });
  assert.deepEqual(Object.keys(sections), REPORT_SECTION_KEYS);
  assert.ok(Object.values(sections).every((items) => Array.isArray(items) && items.length === 0));
});

test("meeting-sum report composition keeps product details and peer business models separated", () => {
  const claimById = new Map([
    ["target", {
      claimCategory: "business_model",
      productName: "XLM"
    }],
    ["peer", {
      claimCategory: "peer_business_model",
      productName: "XLM"
    }],
    ["compatibility", {
      claimCategory: "model_compatibility",
      productName: "XLM"
    }],
    ["benchmark", {
      claimCategory: "performance_benchmark",
      productName: "XLM"
    }],
    ["ecosystem", {
      claimCategory: "ecosystem_affiliation",
      productName: "XLM"
    }]
  ]);

  assert.equal(isReportItemCompositionAllowed(
    "businessModel",
    { claimIds: ["target", "peer"] },
    claimById
  ), false);
  assert.equal(isReportItemCompositionAllowed(
    "products",
    { claimIds: ["compatibility", "benchmark", "ecosystem"] },
    claimById
  ), false);
  assert.equal(isReportItemCompositionAllowed(
    "products",
    { claimIds: ["compatibility", "benchmark"] },
    claimById
  ), true);
});

test("meeting-sum state transitions publish only through generated", () => {
  const generated = transitionMeetingSumReport({ status: "processing" }, "generate");
  const published = transitionMeetingSumReport(generated, "publish");

  assert.equal(published.status, "published");
  assert.throws(
    () => transitionMeetingSumReport({ status: "processing" }, "publish"),
    /transition not allowed/
  );
  assert.equal(canTransitionMeetingSumReport("needs_review", "retry"), true);
  assert.equal(canTransitionMeetingSumReport("unknown", "retry"), false);
  assert.equal(transitionMeetingSumReport({ status: "published" }, "regenerate").status, "processing");
});
