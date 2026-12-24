(function initWikiPersonFactProfile(global) {
  function preferRelationRole(currentRole = "", incomingRole = "") {
    const current = String(currentRole || "").trim();
    const incoming = String(incomingRole || "").trim();
    if (!current) return incoming || "职务";
    if (!incoming) return current || "职务";
    return relationRoleScore(incoming) >= relationRoleScore(current) ? incoming : current;
  }

  function relationRoleScore(value = "") {
    const text = String(value || "").trim();
    let score = Math.min(text.length, 30);
    if (/CEO|首席执行官/.test(text)) score += 20;
    if (/CTO|CFO|COO|总经理|董事长|负责人/.test(text)) score += 8;
    if (/联合创始人/.test(text)) score += 6;
    else if (/创始人/.test(text)) score += 5;
    return score;
  }

  function createPersonFactProfile({
    acceptedFacts,
    preferCareerProfileFacts,
    dedupePersonWorkFacts,
    mergeCurrentWorkFacts,
    mergeRoleText,
    isDisplayableWorkFact,
    isDisplayableEducationFact,
    compactPeriod,
    normalizeDisplayLine,
    factCompanyName
  } = {}) {
    function buildProfileSummary(entry = {}) {
      const role = profileCurrentRoleFacts(entry)[0];
      if (role) {
        const value = role.normalizedValue || role.value || {};
        const title = value.role || entry.personProfile?.currentTitle || "CEO";
        const company = factCompanyName(value) || (entry.personProfile?.currentCompanies || [])[0] || "关联公司";
        return `${entry.title || "该人物"}现任${company} ${title}。`;
      }
      return entry.summary || "";
    }

    function updateProfileFromFacts(entry = {}) {
      const profile = { ...(entry.personProfile || {}) };
      const facts = acceptedFacts(entry);
      const roles = profileCurrentRoleFacts({ ...entry, personFacts: facts });
      if (roles.length) {
        profile.currentTitle = roles[0].normalizedValue?.role || profile.currentTitle || "";
        profile.currentCompanies = Array.from(new Set(roles.map((fact) => factCompanyName(fact.normalizedValue)).filter(Boolean)));
        profile.companyRelations = mergeCompanyRelations(profile.companyRelations || [], roles);
      }
      profile.workHistory = buildStructuredWorkHistory(facts);
      profile.educationHistory = buildStructuredEducationHistory(facts);
      profile.sourceCoverage = {
        ...(profile.sourceCoverage || {}),
        workExperience: facts.some((fact) => fact.factType === "work_experience") ? "internal" : profile.sourceCoverage?.workExperience || "",
        education: facts.some((fact) => fact.factType === "education" && isDisplayableEducationFact(fact))
          ? "career_profile"
          : (facts.some((fact) => fact.factType === "education") ? "" : profile.sourceCoverage?.education || ""),
        news: facts.some((fact) => fact.factType === "news") ? "media" : profile.sourceCoverage?.news || "",
        opinions: facts.some((fact) => fact.factType === "opinion") ? "media" : profile.sourceCoverage?.opinions || ""
      };
      profile.profileText = profile.profileText || entry.sections?.人物简介 || entry.summary || "";
      return profile;
    }

    function buildStructuredWorkHistory(facts = []) {
      const currentRoles = preferCareerProfileFacts(facts.filter((fact) => fact.factType === "current_role" && isDisplayableWorkFact(fact)));
      const workHistory = dedupePersonWorkFacts(preferCareerProfileFacts(facts.filter((fact) => fact.factType === "work_experience" && isDisplayableWorkFact(fact))));
      return mergeCurrentWorkFacts([...currentRoles, ...workHistory])
        .map((fact) => {
          const value = fact.normalizedValue || fact.value || {};
          return {
            organization: factCompanyName(value) || value.companyName || "",
            role: value.role || value.title || "",
            period: value.period || compactPeriod(value) || (value.isCurrent ? "当前任职" : ""),
            startDate: value.startDate || "",
            endDate: value.endDate || "",
            isCurrent: Boolean(fact.factType === "current_role" || value.isCurrent),
            location: value.location || "",
            employmentType: value.employmentType || "",
            description: value.description || value.summary || "",
            sourceUrl: value.sourceUrl || value.url || "",
            sourceName: value.sourceName || "",
            sourceType: value.sourceType || ""
          };
        })
        .filter((row) => row.organization && row.role);
    }

    function buildStructuredEducationHistory(facts = []) {
      return preferCareerProfileFacts(facts.filter((fact) => fact.factType === "education" && isDisplayableEducationFact(fact)))
        .map((fact) => {
          const value = fact.normalizedValue || fact.value || {};
          return {
            school: value.school || value.organization || "",
            degree: value.degree || "",
            field: value.field || "",
            period: value.period || compactPeriod(value),
            startDate: value.startDate || "",
            endDate: value.endDate || "",
            location: value.location || "",
            description: value.description || value.summary || "",
            sourceUrl: value.sourceUrl || value.url || "",
            sourceName: value.sourceName || "",
            sourceType: value.sourceType || ""
          };
        })
        .filter((row) => row.school && (row.degree || row.field || row.period));
    }

    function mergeCompanyRelations(existing = [], roleFacts = []) {
      const byKey = new Map();
      for (const relation of existing || []) {
        const normalized = normalizeCompanyRelationRow({
          ...relation,
          relationType: relation.relationType || "current_role"
        });
        const key = resolveCompanyRelationKey(normalized, byKey);
        if (!key) continue;
        const current = byKey.get(key);
        byKey.set(key, current ? mergeCompanyRelationRows(current, normalized) : normalized);
      }
      for (const fact of roleFacts) {
        const value = fact.normalizedValue || {};
        const companyName = factCompanyName(value);
        if (!companyName) continue;
        const normalized = normalizeCompanyRelationRow({
          companyEntryId: value.companyEntryId || "",
          companyId: value.companyEntryId || value.companyId || "",
          companyName,
          role: value.role || "职务",
          relationType: value.isCurrent ? "current_role" : "past_role",
          _fromFact: true
        });
        const key = resolveCompanyRelationKey(normalized, byKey);
        if (!key) continue;
        const current = byKey.get(key);
        byKey.set(key, current ? mergeCompanyRelationRows(current, normalized) : normalized);
      }
      return Array.from(byKey.values()).map(({ _fromFact, ...row }) => row);
    }

    function normalizeCompanyRelationRow(relation = {}) {
      return {
        ...relation,
        companyEntryId: String(relation.companyEntryId || relation.companyId || "").trim(),
        companyId: String(relation.companyId || relation.companyEntryId || "").trim(),
        companyName: String(relation.companyName || "").trim(),
        role: String(relation.role || "职务").trim() || "职务",
        relationType: String(relation.relationType || "current_role").trim() || "current_role"
      };
    }

    function companyRelationKey(relation = {}) {
      const id = String(relation.companyEntryId || relation.companyId || "").trim();
      if (id) return `id:${id}:${relation.relationType}`;
      const name = normalizeDisplayLine(relation.companyName || "");
      return name ? `name:${name}:${relation.relationType}` : "";
    }

    function resolveCompanyRelationKey(relation = {}, byKey = new Map()) {
      const directKey = companyRelationKey(relation);
      if (directKey && byKey.has(directKey)) return directKey;
      const nameKey = normalizeDisplayLine(relation.companyName || "");
      if (!nameKey) return directKey;
      for (const [key, current] of byKey.entries()) {
        if (String(current.relationType || "") !== String(relation.relationType || "")) continue;
        if (normalizeDisplayLine(current.companyName || "") === nameKey) return key;
      }
      return directKey;
    }

    function mergeCompanyRelationRows(current = {}, incoming = {}) {
      const currentFromFact = Boolean(current._fromFact);
      const incomingFromFact = Boolean(incoming._fromFact);
      if (currentFromFact && incomingFromFact) {
        return {
          ...current,
          ...incoming,
          companyEntryId: current.companyEntryId || incoming.companyEntryId || "",
          companyId: current.companyId || incoming.companyId || "",
          companyName: current.companyName || incoming.companyName || "",
          role: mergeRoleText(current.role, incoming.role),
          _fromFact: true
        };
      }
      if (!currentFromFact && incomingFromFact) {
        return {
          ...current,
          ...incoming,
          companyEntryId: current.companyEntryId || incoming.companyEntryId || "",
          companyId: current.companyId || incoming.companyId || "",
          companyName: current.companyName || incoming.companyName || "",
          _fromFact: true
        };
      }
      if (currentFromFact && !incomingFromFact) {
        return {
          ...incoming,
          ...current,
          companyEntryId: current.companyEntryId || incoming.companyEntryId || "",
          companyId: current.companyId || incoming.companyId || "",
          companyName: current.companyName || incoming.companyName || "",
          _fromFact: true
        };
      }
      return {
        ...current,
        ...incoming,
        companyEntryId: current.companyEntryId || incoming.companyEntryId || "",
        companyId: current.companyId || incoming.companyId || "",
        companyName: current.companyName || incoming.companyName || "",
        role: preferRelationRole(current.role, incoming.role),
        _fromFact: false
      };
    }

    function profileCurrentRoleFacts(entry = {}) {
      const facts = acceptedFacts(entry);
      const roles = facts.filter((fact) => (
        fact.factType === "current_role" || (fact.factType === "work_experience" && fact.normalizedValue?.isCurrent)
      ));
      return preferCareerProfileFacts(roles.filter((fact) => isTrustedCurrentCompanyFact(entry, fact)));
    }

    function isTrustedCurrentCompanyFact(entry = {}, fact = {}) {
      if (!isDisplayableWorkFact(fact)) return false;
      const value = fact.normalizedValue || fact.value || {};
      const organization = String(factCompanyName(value) || value.companyName || "").trim();
      if (value.companyEntryId || value.companyId) return true;
      if (/^(career_profile|internal|official)$/.test(String(value.sourceType || ""))) return true;
      const knownCompanyKeys = knownProfileCompanyKeys(entry.personProfile || {});
      if (!knownCompanyKeys.size) return true;
      return knownCompanyKeys.has(normalizeDisplayLine(organization));
    }

    function knownProfileCompanyKeys(profile = {}) {
      const names = [
        ...(Array.isArray(profile.currentCompanies) ? profile.currentCompanies : []),
        ...(Array.isArray(profile.companyRelations) ? profile.companyRelations.map((relation) => relation.companyName) : [])
      ];
      return new Set(names.map(normalizeDisplayLine).filter(Boolean));
    }

    return {
      buildProfileSummary,
      buildStructuredEducationHistory,
      buildStructuredWorkHistory,
      mergeCompanyRelations,
      profileCurrentRoleFacts,
      updateProfileFromFacts
    };
  }

  const api = { createPersonFactProfile };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonFactProfile = api;
})(typeof window !== "undefined" ? window : globalThis);
