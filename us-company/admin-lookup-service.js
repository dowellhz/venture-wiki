const { normalizeUsCompanyLookupName } = require("./name-utils.js");

const US_COMPANY_LEGAL_SUFFIXES = new Set([
  "inc",
  "incorporated",
  "corp",
  "corporation",
  "co",
  "company",
  "llc",
  "ltd",
  "limited",
  "plc",
  "pbc"
]);

function collectCandidateLookupNames(candidate = {}, result = {}) {
  return collectLookupNames([
    candidate.nameEn,
    candidate.companyName,
    candidate.candidateName,
    candidate.publishedEntryTitle,
    candidate.linkedEntryTitle,
    result.companyName,
    result.entryTitle
  ]);
}

function entryMatchesLookupNames(entry = {}, targets = new Set()) {
  const names = collectLookupNames([
    entry.title,
    entry.name,
    entry.nameEn,
    entry.companyName,
    entry.englishName,
    entry.companyIntroData?.basicInfo?.companyName,
    entry.companyIntroData?.basicInfo?.公司名称,
    entry.companyIntroData?.basicInfo?.englishName,
    entry.companyIntroData?.basic?.companyName
  ]);
  return Array.from(names).some((name) => targets.has(name));
}

function collectLookupNames(values = []) {
  return new Set(values
    .flatMap((value) => Array.isArray(value) ? value : [value])
    .flatMap((value) => expandUsCompanyLookupNames(value || ""))
    .filter(Boolean));
}

function expandUsCompanyLookupNames(value = "") {
  const raw = String(value || "").trim();
  if (!raw) return [];
  const names = [normalizeUsCompanyLookupName(raw)];
  const withoutSuffix = stripUsCompanyLegalSuffix(raw);
  if (withoutSuffix && withoutSuffix !== raw) names.push(normalizeUsCompanyLookupName(withoutSuffix));
  return Array.from(new Set(names.filter(Boolean)));
}

function stripUsCompanyLegalSuffix(value = "") {
  const words = String(value || "").trim().split(/\s+/).filter(Boolean);
  while (words.length && US_COMPANY_LEGAL_SUFFIXES.has(normalizeLegalSuffixToken(words[words.length - 1]))) {
    words.pop();
  }
  return words.join(" ").trim();
}

function normalizeLegalSuffixToken(value = "") {
  return String(value || "").toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "");
}

module.exports = {
  collectCandidateLookupNames,
  entryMatchesLookupNames
};
