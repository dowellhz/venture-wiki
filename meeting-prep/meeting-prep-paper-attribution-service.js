"use strict";

function assessPaperAttribution(paper = {}, people = [], company = {}) {
  const authors = Array.isArray(paper.authors) ? paper.authors : [];
  const matches = authors.flatMap((author) => people.map((person) => matchAuthor(author, person, paper, company)))
    .filter((item) => item.score > 0)
    .sort((left, right) => right.score - left.score);
  const best = matches[0] || { score: 0, signals: [], personId: "" };
  return {
    status: best.score >= 0.85 ? "confirmed" : best.score >= 0.6 ? "probable" : "unverified",
    confidence: best.score,
    personId: best.personId,
    signals: best.signals,
    requiresReview: best.score < 0.85
  };
}

function matchAuthor(author = {}, person = {}, paper = {}, company = {}) {
  let score = 0;
  const signals = [];
  if (author.personId && author.personId === person.id) {
    score += 0.85;
    signals.push("person_id");
  }
  const authorNames = normalizedSet([author.name, ...(author.aliases || [])]);
  const personNames = normalizedSet([person.title, person.name, ...(person.aliases || []), person.personProfile?.englishName]);
  if ([...authorNames].some((name) => personNames.has(name))) {
    score += 0.25;
    signals.push("name");
  }
  const affiliations = normalizedSet(author.affiliations || []);
  const companyNames = normalizedSet([company.title, company.name, ...(company.aliases || [])]);
  if ([...affiliations].some((name) => companyNames.has(name))) {
    score += 0.35;
    signals.push("company_affiliation");
  }
  if (employmentOverlapsPublication(person, company, paper)) {
    score += 0.2;
    signals.push("employment_overlap");
  }
  return { score: Math.min(1, score), signals, personId: person.id || "" };
}

function employmentOverlapsPublication(person, company, paper) {
  const year = Number(paper.publicationYear || new Date(paper.publishedAt || "").getUTCFullYear());
  if (!Number.isInteger(year)) return false;
  return (person.personFacts || []).some((fact) => {
    if (fact.factType !== "work_experience" || fact.status && fact.status !== "accepted") return false;
    const value = fact.value || fact.data || {};
    const organizations = normalizedSet([value.organization, value.companyId]);
    const companyKeys = normalizedSet([company.id, company.title, company.name]);
    const start = Number(String(value.startDate || "").slice(0, 4)) || -Infinity;
    const end = Number(String(value.endDate || "").slice(0, 4)) || Infinity;
    return [...organizations].some((item) => companyKeys.has(item)) && year >= start && year <= end;
  });
}

function normalizedSet(values = []) {
  return new Set((Array.isArray(values) ? values : [values])
    .map((value) => String(value || "").normalize("NFKC").replace(/\s+/g, "").toLowerCase())
    .filter(Boolean));
}

module.exports = { assessPaperAttribution };
