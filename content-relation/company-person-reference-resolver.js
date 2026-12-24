"use strict";

function companyPersonReferences(company = {}) {
  if (company?.type !== "公司") return [];
  const references = [];
  for (const link of structuredPeopleLinks(company)) {
    references.push({
      personEntryId: clean(link.personEntryId || link.personId),
      personName: clean(link.personName || link.name),
      role: clean(link.role) || "职务",
      relationType: clean(link.relationType) || "current_role",
      sourcePath: "peopleLinks"
    });
  }
  const ceoName = clean(company.companyIntroData?.basicInfo?.CEO);
  if (ceoName) {
    references.push({
      personEntryId: "",
      personName: ceoName,
      role: "CEO",
      relationType: "current_role",
      sourcePath: "companyIntroData.basicInfo.CEO"
    });
  }
  return dedupeReferences(references);
}

function resolveCompanyPersonReferences(company = {}, matchedPeople = []) {
  const people = (Array.isArray(matchedPeople) ? matchedPeople : [])
    .filter((entry) => entry?.type === "人物" && entry.id);
  return companyPersonReferences(company).flatMap((reference) => {
    const person = resolvePerson(reference, people);
    if (!person) return [];
    return [{
      ...reference,
      personEntryId: person.id,
      personName: person.title || reference.personName
    }];
  });
}

function unresolvedCompanyPersonNames(company = {}) {
  return Array.from(new Set(companyPersonReferences(company)
    .filter((reference) => !reference.personEntryId)
    .map((reference) => reference.personName)
    .filter(Boolean)));
}

function structuredPeopleLinks(company = {}) {
  const candidates = [
    company.peopleLinks,
    company.companyPeople,
    company.peopleRelations
  ];
  return candidates.flatMap((value) => Array.isArray(value) ? value : []);
}

function resolvePerson(reference = {}, people = []) {
  const id = clean(reference.personEntryId);
  if (id) return people.find((person) => person.id === id) || null;
  const name = normalizeName(reference.personName);
  if (!name) return null;
  const matches = people.filter((person) => personNames(person).includes(name));
  return matches.length === 1 ? matches[0] : null;
}

function personNames(person = {}) {
  return [
    person.title,
    ...(Array.isArray(person.aliases) ? person.aliases : [])
  ].map(normalizeName).filter(Boolean);
}

function dedupeReferences(references = []) {
  const byKey = new Map();
  for (const reference of references) {
    const key = [
      clean(reference.personEntryId),
      normalizeName(reference.personName),
      clean(reference.role).toLowerCase(),
      clean(reference.relationType)
    ].join("|");
    if (!byKey.has(key)) byKey.set(key, reference);
  }
  return Array.from(byKey.values());
}

function normalizeName(value) {
  return clean(value).toLocaleLowerCase("zh-Hans-CN");
}

function clean(value) {
  return String(value || "").trim();
}

module.exports = {
  companyPersonReferences,
  resolveCompanyPersonReferences,
  unresolvedCompanyPersonNames
};
