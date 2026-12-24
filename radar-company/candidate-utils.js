const { companyAliasCandidates, normalizeCompanyLookupName } = require("../company/public.js");
const { normalizeCompactCompanyName } = require("../shared/company-name-normalizer.js");
const { buildCompanyIngestCandidateIdentityKey } = require("../company/public.js");
const { companyNamesExactOrSafeNested } = require("../company/public.js");

function findRadarCompanyEntry(companyName, entries = []) {
  const targetNames = buildCandidateNames(companyName);
  if (!targetNames.length) return null;
  return (entries || []).find((entry) => {
    if (entry?.type !== "公司") return false;
    const rawEntryNames = buildRawEntryNames(entry);
    if (rawEntryNames.some((entryName) => companyNamesExactOrSafeNested(companyName, entryName))) return true;
    const entryNames = buildEntryNames(entry);
    return targetNames.some((target) => entryNames.some((entryName) => isSafeRadarNameContainment(target, entryName)));
  }) || null;
}

function createRadarCompanyEntryLookup(entries = []) {
  const records = (entries || [])
    .filter((entry) => entry?.type === "公司")
    .map((entry) => ({
      entry,
      rawNames: buildRawEntryNames(entry),
      entryNames: buildEntryNames(entry)
    }));

  return function lookupRadarCompanyEntry(companyName) {
    const targetNames = buildCandidateNames(companyName);
    if (!targetNames.length) return null;
    return records.find(({ rawNames, entryNames }) => {
      if (rawNames.some((entryName) => companyNamesExactOrSafeNested(companyName, entryName))) return true;
      return targetNames.some((target) => entryNames.some((entryName) => isSafeRadarNameContainment(target, entryName)));
    })?.entry || null;
  };
}

function radarCandidateIdentityKey(candidate = {}) {
  return buildCompanyIngestCandidateIdentityKey({
    ...candidate,
    companyName: candidate.companyName || candidate.entryTitle
  });
}

function buildCandidateNames(companyName) {
  return normalizeRadarNameVariants(companyName);
}

function buildEntryNames(entry) {
  return buildRawEntryNames(entry)
    .flatMap(normalizeRadarNameVariants)
    .filter((value, index, list) => list.indexOf(value) === index);
}

function buildRawEntryNames(entry) {
  return [
    entry?.title,
    ...normalizeRawAliasList(entry?.companyAliases),
    ...normalizeRawAliasList(entry?.aliases),
    ...companyAliasCandidates(entry)
  ]
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .filter((value, index, list) => list.indexOf(value) === index);
}

function normalizeRawAliasList(value) {
  if (Array.isArray(value)) return value.map((item) => String(item || "").trim()).filter(Boolean);
  return String(value || "")
    .split(/[、,，;；\n\r/｜|]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeRadarName(value) {
  return normalizeCompanyLookupName(String(value || "").replace(/[（(].*?[）)]/g, ""));
}

function normalizeRadarLooseName(value) {
  return normalizeCompactCompanyName(value);
}

function normalizeRadarNameVariants(value) {
  const variants = [normalizeRadarName(value), normalizeRadarLooseName(value)].filter(Boolean);
  return variants.filter((item, index, list) => list.indexOf(item) === index);
}

function isSafeRadarNameContainment(candidateName, entryName) {
  const candidate = String(candidateName || "").trim();
  const entry = String(entryName || "").trim();
  if (!candidate || !entry || candidate === entry) return false;
  if (entry.length < 4 && !/[a-z]/i.test(entry)) return false;
  if (!candidate.includes(entry)) return false;
  const extra = candidate.replace(entry, "");
  if (!extra || extra.length > 18) return false;
  if (/(融资|宣布|完成|获|轮|投资|首年|数亿|数千万|千万|百万|美元|人民币|破局者|服务商|供应商|提供商|场景|方案|平台|科技|智能|公司|企业)/.test(extra)) return true;
  return /^[a-z0-9\-_\s]+$/i.test(extra);
}

module.exports = {
  createRadarCompanyEntryLookup,
  findRadarCompanyEntry,
  radarCandidateIdentityKey,
  isSafeRadarNameContainment
};
