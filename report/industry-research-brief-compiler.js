"use strict";

function compileIndustryResearchUnits(planning = {}, { maxUnits = 3 } = {}) {
  const queryGroups = Array.isArray(planning.queryGroups) ? planning.queryGroups : [];
  if (!queryGroups.length) return [];
  const unitCount = Math.max(1, Math.min(Number(maxUnits) || 3, queryGroups.length));
  const sectionsById = new Map(
    (Array.isArray(planning.sections) ? planning.sections : [])
      .map((section) => [String(section?.id || "").trim(), section])
      .filter(([id]) => id)
  );
  const units = Array.from({ length: unitCount }, (_, index) => ({
    id: `unit_${index + 1}`,
    objective: String(planning.objective || "").trim(),
    sectionIds: [],
    sectionTitles: [],
    queries: [],
    preferredSourceTypes: []
  }));
  for (const [index, group] of queryGroups.entries()) {
    const bucketIndex = Math.min(
      unitCount - 1,
      Math.floor(index * unitCount / queryGroups.length)
    );
    const unit = units[bucketIndex];
    const sectionIds = stringArray(group?.sectionIds);
    unit.sectionIds.push(...sectionIds);
    unit.sectionTitles.push(...sectionIds.map((id) => {
      const section = sectionsById.get(id);
      return String(section?.title || section?.templateSection || id).trim();
    }));
    unit.queries.push(...stringArray(group?.queries));
    unit.preferredSourceTypes.push(...stringArray(group?.preferredSourceTypes));
  }
  return units.map((unit) => ({
    ...unit,
    sectionIds: dedupe(unit.sectionIds),
    sectionTitles: dedupe(unit.sectionTitles),
    queries: dedupe(unit.queries),
    preferredSourceTypes: dedupe(unit.preferredSourceTypes)
  }));
}

function stringArray(value) {
  return (Array.isArray(value) ? value : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean);
}

function dedupe(values = []) {
  return Array.from(new Set(values.filter(Boolean)));
}

module.exports = {
  compileIndustryResearchUnits
};
