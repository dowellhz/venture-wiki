"use strict";

const crypto = require("node:crypto");
const {
  resolveSupplementalMaterialType
} = require("./meeting-prep-supplemental-material.js");

const PURPOSES = Object.freeze(["intro", "investment", "technical_diligence", "partnership"]);
const PURPOSE_LABELS = Object.freeze({
  intro: "初次了解",
  investment: "投资判断",
  technical_diligence: "技术尽调",
  partnership: "合作交流"
});
const SECTION_KEYS = Object.freeze([
  "executiveSummary", "company", "leadership", "industry", "papers",
  "recentDevelopments", "materialAnalysis", "keyJudgments", "questions", "sources"
]);

function normalizeMeetingPrepRequest(input = {}, { now = () => new Date().toISOString() } = {}) {
  const companyId = clean(input.companyId);
  const companyName = clean(input.companyName);
  const attendeeNames = unique(input.attendeeNames);
  const focusTopics = unique(input.focusTopics);
  const knownFacts = unique(input.knownFacts);
  const supplementalMaterials = normalizeSupplementalMaterials(input.supplementalMaterials);
  const purpose = PURPOSES.includes(input.purpose) ? input.purpose : "intro";
  const meetingAt = normalizeDate(input.meetingAt) || now();
  const requestedAt = normalizeDate(input.requestedAt) || now();
  return {
    generationId: clean(input.generationId),
    companyId,
    companyName,
    subjectName: buildResearchSubjectName({ companyName, attendeeNames, focusTopics, knownFacts }),
    meetingAt,
    purpose,
    attendeeNames,
    focusTopics,
    knownFacts,
    supplementalMaterials,
    sourcePrompt: clean(input.sourcePrompt),
    requestedBy: clean(input.requestedBy),
    requestedAt
  };
}

function normalizeSupplementalMaterials(values = []) {
  return (Array.isArray(values) ? values : []).slice(0, 3).map((item, index) => {
    const originalText = String(item?.text || item?.markdown || "").trim();
    const text = originalText.slice(0, 80000);
    const materialType = resolveSupplementalMaterialType(item);
    return {
      id: clean(item?.id) || `meeting-material-${index + 1}`,
      filename: clean(item?.filename || item?.title) || `补充材料 ${index + 1}`,
      text,
      engine: clean(item?.engine),
      sourceType: materialType?.sourceType || "user_document",
      path: clean(item?.path),
      stagedPath: clean(item?.stagedPath),
      size: Math.max(0, Number(item?.size || 0)),
      messageId: clean(item?.messageId),
      truncated: originalText.length > text.length
    };
  }).filter((item) => item.text);
}

function meetingPurposeLabel(value) {
  return PURPOSE_LABELS[value] || PURPOSE_LABELS.intro;
}

function validateMeetingPrepRequest(request = {}) {
  const errors = [];
  if (!hasResearchSubject(request)) {
    errors.push("company, attendee, focus topic or known fact is required");
  }
  if (!normalizeDate(request.meetingAt)) errors.push("meetingAt must be a valid date");
  return errors;
}

function buildMeetingBriefId(request = {}) {
  const subject = request.companyId || request.companyName || request.subjectName
    || buildResearchSubjectName(request);
  const key = [subject, request.meetingAt, request.purpose].map(clean).join("|");
  return `meeting_brief_${crypto.createHash("sha256").update(key).digest("hex").slice(0, 20)}`;
}

function buildResearchSubjectName(input = {}) {
  const companyName = clean(input.companyName);
  if (companyName) return companyName;
  const people = unique(input.attendeeNames).slice(0, 2);
  const topics = unique(input.focusTopics).slice(0, 2);
  if (people.length && topics.length) return `${people.join("、")} · ${topics.join("、")}`;
  if (people.length) return people.join("、");
  if (topics.length) return topics.join("、");
  const fact = unique(input.knownFacts)[0] || "";
  return fact ? fact.slice(0, 48) : "";
}

function hasResearchSubject(request = {}) {
  return Boolean(
    clean(request.companyId)
    || clean(request.companyName)
    || unique(request.attendeeNames).length
    || unique(request.focusTopics).length
    || unique(request.knownFacts).length
  );
}

function clean(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function unique(values = []) {
  return [...new Set((Array.isArray(values) ? values : [values]).map(clean).filter(Boolean))];
}

function normalizeDate(value) {
  const date = new Date(value || "");
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

module.exports = {
  PURPOSES,
  SECTION_KEYS,
  buildResearchSubjectName,
  buildMeetingBriefId,
  meetingPurposeLabel,
  normalizeMeetingPrepRequest,
  normalizeSupplementalMaterials,
  validateMeetingPrepRequest
};
