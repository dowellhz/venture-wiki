function buildDuplicatePersonPairs(people = [], {
  name = "",
  leftId = "",
  rightId = "",
  minSameNameCount = 2,
  maxPairs = 50
} = {}) {
  if (leftId && rightId) {
    const left = people.find((entry) => entry.id === leftId);
    const right = people.find((entry) => entry.id === rightId);
    if (!left || !right) throw new Error(`pair not found: ${leftId} / ${rightId}`);
    return [{ left, right }];
  }
  const pairs = [];
  for (const group of groupDuplicatePeopleByName(people, { name, minSameNameCount })) {
    const sorted = group.entries.sort(compareDuplicateCandidate);
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        pairs.push({ left: sorted[i], right: sorted[j], name: group.name });
        if (pairs.length >= maxPairs) return pairs;
      }
    }
  }
  return pairs;
}

function groupDuplicatePeopleByName(people = [], { name = "", minSameNameCount = 2 } = {}) {
  const targetName = normalizePersonName(name);
  const groups = new Map();
  for (const entry of people || []) {
    if (!entry || entry.type !== "人物") continue;
    const normalizedName = normalizePersonName(entry.title);
    if (!normalizedName || (targetName && normalizedName !== targetName)) continue;
    if (!groups.has(normalizedName)) groups.set(normalizedName, { name: entry.title || "", entries: [] });
    groups.get(normalizedName).entries.push(entry);
  }
  return Array.from(groups.values())
    .filter((group) => group.entries.length >= minSameNameCount)
    .sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
}

function summarizeOutputPerson(entry = {}) {
  return {
    id: entry.id || "",
    title: entry.title || "",
    role: entry.personProfile?.currentTitle || "",
    companies: entry.personProfile?.currentCompanies || [],
    relations: (entry.personProfile?.companyRelations || []).map((relation) => ({
      companyId: relation.companyEntryId || relation.companyId || "",
      companyName: relation.companyName || "",
      role: relation.role || ""
    })),
    summary: entry.summary || "",
    updatedAt: entry.updatedAt || ""
  };
}

function normalizePersonName(value = "") {
  return String(value || "").replace(/\s+/g, "").trim().toLowerCase();
}

function compareDuplicateCandidate(left = {}, right = {}) {
  const leftTime = Date.parse(left.updatedAt || "") || 0;
  const rightTime = Date.parse(right.updatedAt || "") || 0;
  if (leftTime !== rightTime) return leftTime - rightTime;
  return String(left.id || "").localeCompare(String(right.id || ""));
}

module.exports = {
  buildDuplicatePersonPairs,
  groupDuplicatePeopleByName,
  summarizeOutputPerson,
  normalizePersonName
};
