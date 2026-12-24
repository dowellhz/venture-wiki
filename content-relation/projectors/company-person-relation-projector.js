"use strict";

const {
  createAssertion,
  createCanonicalNode,
  createEvidence
} = require("../relation-model.js");
const { relationPredicates } = require("./person-company-relation-projector.js");

const PROJECTOR_KEY = "company_person_v1";

function projectCompanyPersonRelations(company = {}, peopleById = new Map(), options = {}) {
  if (company?.type !== "公司" || !company.id) return emptyProjection();
  const companyNode = createCanonicalNode({
    displayType: "company",
    canonicalRefType: "wiki_entry",
    canonicalRefId: company.id,
    label: company.title || company.id,
    data: { status: company.status || "" }
  });
  const nodes = [companyNode];
  const assertions = [];
  const evidence = [];
  for (const relation of Array.isArray(options.relations) ? options.relations : []) {
    const personId = String(relation.personEntryId || "").trim();
    const person = peopleById.get(personId);
    if (!personId || !person) continue;
    const personNode = createCanonicalNode({
      displayType: "person",
      canonicalRefType: "wiki_entry",
      canonicalRefId: personId,
      label: person.title || relation.personName || personId,
      data: { status: person.status || "" }
    });
    nodes.push(personNode);
    for (const predicate of relationPredicates(relation)) {
      const assertion = createAssertion({
        subjectNodeId: personNode.id,
        predicate,
        objectNodeId: companyNode.id,
        ownerType: "wiki_entry",
        ownerId: company.id,
        projectorKey: PROJECTOR_KEY,
        sourceRevision: options.sourceRevision || "",
        scopeKey: relationScopeKey(relation, predicate),
        data: {
          role: relation.role || "",
          relationType: relation.relationType || ""
        }
      });
      assertions.push(assertion);
      evidence.push(createEvidence({
        assertionId: assertion.id,
        evidenceType: "domain_record",
        entryId: company.id,
        section: relation.sourcePath === "companyIntroData.basicInfo.CEO" ? "CEO" : "人物关联",
        data: {
          path: relation.sourcePath || "peopleLinks",
          role: relation.role || ""
        }
      }));
    }
  }
  return { projectorKey: PROJECTOR_KEY, nodes, assertions, evidence };
}

function relationScopeKey(relation = {}, predicate = "") {
  return [
    predicate,
    String(relation.role || "").trim().toLowerCase(),
    relation.startDate || "",
    relation.endDate || ""
  ].join("|");
}

function emptyProjection() {
  return { projectorKey: PROJECTOR_KEY, nodes: [], assertions: [], evidence: [] };
}

module.exports = {
  PROJECTOR_KEY,
  projectCompanyPersonRelations
};
