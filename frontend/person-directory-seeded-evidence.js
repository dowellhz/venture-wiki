(function initWikiPersonDirectorySeededEvidence(global) {
  function create({ facts = null } = {}) {
    function buildSeededEvidenceAndFacts(personId, person, { summary } = {}) {
      if (!facts) return { evidence: [], personFacts: [] };
      const evidence = [];
      const personFacts = [];
      const companyById = new Map((person.sourceCompanies || []).map((company) => [company.id, company]));
      for (const relation of person.companyRelations || []) {
        const sourceEntry = companyById.get(relation.companyId) || { id: relation.companyId, title: relation.companyName };
        const sourceEvidence = facts.buildInternalEvidence({
          personId,
          sourceEntry,
          claimPath: relation.sourceClaimPath || "CEO",
          excerpt: `${relation.companyName || "关联公司"} CEO：${person.name}`
        });
        evidence.push(sourceEvidence);
        personFacts.push(facts.buildFact({
          personId,
          factType: "current_role",
          status: "accepted",
          confidence: 0.82,
          value: {
            organization: relation.companyName || "",
            companyEntryId: relation.companyId || "",
            role: relation.role || "CEO",
            isCurrent: true,
            summary: `${person.name}现任${relation.companyName || "关联公司"} ${relation.role || "CEO"}。`
          },
          evidenceIds: [sourceEvidence.id]
        }));
        personFacts.push(facts.buildFact({
          personId,
          factType: "work_experience",
          status: "accepted",
          confidence: 0.78,
          value: {
            organization: relation.companyName || "",
            companyEntryId: relation.companyId || "",
            role: relation.role || "CEO",
            isCurrent: true,
            period: "当前任职"
          },
          evidenceIds: [sourceEvidence.id]
        }));
      }
      if (summary) {
        const sourceEntry = (person.sourceCompanies || [])[0] || {};
        const sourceEvidence = facts.buildInternalEvidence({
          personId,
          sourceEntry,
          claimPath: "person.seed.summary",
          excerpt: summary
        });
        evidence.push(sourceEvidence);
        personFacts.push(facts.buildFact({
          personId,
          factType: "profile",
          status: "accepted",
          confidence: 0.72,
          value: { summary },
          evidenceIds: [sourceEvidence.id]
        }));
      }
      appendSectionFacts({ personId, person, factType: "news", claimPath: "sections.近期动态", evidence, personFacts });
      appendSectionFacts({ personId, person, factType: "opinion", claimPath: "sections.观点", evidence, personFacts });
      return {
        evidence: facts.mergeEvidence([], evidence),
        personFacts: facts.mergeFacts([], personFacts)
      };
    }

    function appendSectionFacts({ personId, person, factType, claimPath, evidence, personFacts }) {
      const items = factType === "news" ? person.newsItems || [] : person.opinionItems || [];
      for (const item of items) {
        const sourceEntry = (person.sourceCompanies || []).find((company) => company.title === item.companyName) || {};
        const sourceEvidence = facts.buildInternalEvidence({
          personId,
          sourceEntry,
          claimPath,
          excerpt: item.text
        });
        evidence.push(sourceEvidence);
        personFacts.push(facts.buildFact({
          personId,
          factType,
          status: "accepted",
          confidence: factType === "news" ? 0.66 : 0.62,
          value: factType === "news"
            ? { title: `${item.companyName ? `${item.companyName}：` : ""}${item.text}`, summary: item.text, relatedCompanyName: item.companyName }
            : { claim: `${item.companyName ? `${item.companyName}：` : ""}${item.text}`, sourceName: sourceEvidence.sourceName },
          evidenceIds: [sourceEvidence.id]
        }));
      }
    }

    return { buildSeededEvidenceAndFacts };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonDirectorySeededEvidence = api;
})(typeof window !== "undefined" ? window : globalThis);
