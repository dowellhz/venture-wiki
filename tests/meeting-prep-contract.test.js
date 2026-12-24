"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildMeetingBriefId,
  meetingPurposeLabel,
  normalizeMeetingPrepRequest,
  validateMeetingPrepRequest
} = require("../meeting-prep/meeting-prep-contract.js");

test("meeting prep request normalizes purpose, lists and stable id", () => {
  const now = () => "2026-07-20T00:00:00.000Z";
  const request = normalizeMeetingPrepRequest({
    generationId: " job_meeting_1 ",
    companyId: " company_1 ",
    meetingAt: "2026-07-25T10:00:00+08:00",
    purpose: "investment",
    attendeeNames: [" Alice ", "Alice"],
    focusTopics: ["产品", "产品", "融资"],
    requestedAt: "2026-07-19T18:00:00+08:00"
  }, { now });
  assert.deepEqual(request.attendeeNames, ["Alice"]);
  assert.deepEqual(request.focusTopics, ["产品", "融资"]);
  assert.equal(request.meetingAt, "2026-07-25T02:00:00.000Z");
  assert.equal(request.generationId, "job_meeting_1");
  assert.equal(request.requestedAt, "2026-07-19T10:00:00.000Z");
  assert.equal(validateMeetingPrepRequest(request).length, 0);
  assert.equal(buildMeetingBriefId(request), buildMeetingBriefId(request));
});

test("meeting prep purpose labels never expose internal enums", () => {
  assert.equal(meetingPurposeLabel("intro"), "初次了解");
  assert.equal(meetingPurposeLabel("technical_diligence"), "技术尽调");
  assert.equal(meetingPurposeLabel("unknown"), "初次了解");
});

test("meeting prep request accepts a person or topic when a startup name is unknown", () => {
  const request = normalizeMeetingPrepRequest({
    attendeeNames: ["刘童璇"],
    focusTopics: ["xLLM", "商业研究"]
  }, { now: () => "2026-07-20T00:00:00.000Z" });
  assert.equal(request.companyName, "");
  assert.equal(request.subjectName, "刘童璇 · xLLM、商业研究");
  assert.deepEqual(validateMeetingPrepRequest(request), []);
  assert.match(buildMeetingBriefId(request), /^meeting_brief_/);
});

test("meeting prep request requires a research subject and valid meeting date", () => {
  assert.deepEqual(validateMeetingPrepRequest({ meetingAt: "bad" }), [
    "company, attendee, focus topic or known fact is required",
    "meetingAt must be a valid date"
  ]);
});

test("meeting prep request retains bounded supplemental evidence metadata and text", () => {
  const request = normalizeMeetingPrepRequest({
    companyName: "RedX",
    supplementalMaterials: [{
      id: "deck-1",
      filename: "RedX.pptx",
      text: "A".repeat(80010),
      sourceType: "forged",
      path: "feishu-file://m1/f1"
    }]
  }, { now: () => "2026-07-20T00:00:00.000Z" });

  assert.equal(request.supplementalMaterials[0].sourceType, "user_presentation");
  assert.equal(request.supplementalMaterials[0].text.length, 80000);
  assert.equal(request.supplementalMaterials[0].truncated, true);

  const pdfRequest = normalizeMeetingPrepRequest({
    companyName: "Copula",
    supplementalMaterials: [{
      filename: "Copula BP.pdf",
      mime: "application/pdf",
      text: "PDF content"
    }]
  }, { now: () => "2026-07-20T00:00:00.000Z" });
  assert.equal(pdfRequest.supplementalMaterials[0].sourceType, "user_document");
});
