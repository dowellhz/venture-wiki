"use strict";

function normalizePresentationBulletGroups(slide = {}) {
  const groups = Array.isArray(slide.bulletGroups) ? slide.bulletGroups : [];
  return groups.map((group, index) => ({
    id: String(group?.id || `group-${index + 1}`),
    heading: String(group?.heading || "").trim(),
    items: (Array.isArray(group?.items) ? group.items : [])
      .map((item) => String(item || "").trim())
      .filter(Boolean),
    continued: Boolean(group?.continued)
  })).filter((group) => group.items.length);
}

function hasStructuredBulletGroups(slide = {}) {
  const groups = normalizePresentationBulletGroups(slide);
  if (groups.length < 2 || groups.length > 3) return false;
  return groups.every(isPresentationCompanyGroup)
    && groups.some((group) => group.continued || group.items.length > 1);
}

function joinPresentationBulletGroup(group = {}) {
  return (group.items || []).map((item) => String(item || "").trim()).join("")
    .replace(/\s+([，。！？；、：）])/g, "$1")
    .replace(/([（])\s+/g, "$1")
    .trim();
}

function mergePresentationBulletContinuations(values = []) {
  const merged = [];
  for (const rawValue of Array.isArray(values) ? values : []) {
    const value = String(rawValue || "").trim();
    if (!value) continue;
    const previous = merged[merged.length - 1];
    if (previous && /[、，,；;：:]$/.test(previous) && !/^.{1,16}[：:]/.test(value)) {
      merged[merged.length - 1] = `${previous}${value}`;
    } else {
      merged.push(value);
    }
  }
  return merged;
}

function compactPresentationBulletGroups(slide = {}, options = {}) {
  const groups = normalizePresentationBulletGroups(slide);
  const companyGroups = groups.filter(isPresentationCompanyGroup);
  if (companyGroups.length < 2
      || !companyGroups.some((group) => group.continued || group.items.length > 1)) return null;
  const requestedMaximum = Number(options.maximumGroups) || (companyGroups.length === 3 ? 3 : 2);
  const maximumGroups = Math.max(2, requestedMaximum);
  const selected = companyGroups.slice(0, maximumGroups);
  const maximumChars = selected.length <= 2 ? 210 : 135;
  const compactText = options.compactText || ((value) => value);
  const compacted = selected.map((group) => ({
    ...group,
    items: [compactText(joinPresentationBulletGroup(group), maximumChars)],
    continued: group.continued || group.items.length > 1
  }));
  return {
    groups: compacted,
    bullets: compacted.flatMap((group) => group.items)
  };
}

function isPresentationCompanyGroup(group = {}) {
  if (String(group.heading || "").trim()) return true;
  const value = joinPresentationBulletGroup(group);
  return /^[^。！？；：]{1,40}[（(][^）)]{0,100}(?:轮|Series|Seed|Pre-|\$|金额未披露)[^）)]*[）)]/.test(value);
}

module.exports = {
  compactPresentationBulletGroups,
  hasStructuredBulletGroups,
  isPresentationCompanyGroup,
  joinPresentationBulletGroup,
  mergePresentationBulletContinuations,
  normalizePresentationBulletGroups
};
