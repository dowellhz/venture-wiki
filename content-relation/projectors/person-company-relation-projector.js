"use strict";

const {
  createAssertion,
  createCanonicalNode,
  createEvidence
} = require("../relation-model.js");

const PROJECTOR_KEY = "person_company_v1";

function projectPersonCompanyRelations(person = {}, companiesById = new Map(), options = {}) {
  if (person?.type !== "人物" || !person.id) return emptyProjection();
  const personNode = createCanonicalNode({
    displayType: "person",
    canonicalRefType: "wiki_entry",
    canonicalRefId: person.id,
    label: person.title || person.id,
    data: { status: person.status || "" }
  });
  const nodes = [personNode];
  const assertions = [];
  const evidence = [];
  for (const relation of authoritativeCompanyRelations(person)) {
    const companyId = String(relation.companyEntryId || relation.companyId || "").trim();
    if (!companyId) continue;
    const company = companiesById.get(companyId) || {};
    const companyNode = createCanonicalNode({
      displayType: "company",
      canonicalRefType: "wiki_entry",
      canonicalRefId: companyId,
      label: company.title || relation.companyName || companyId,
      data: { status: company.status || "" }
    });
    nodes.push(companyNode);
    for (const predicate of relationPredicates(relation)) {
      const assertion = createAssertion({
        subjectNodeId: personNode.id,
        predicate,
        objectNodeId: companyNode.id,
        ownerType: "wiki_entry",
        ownerId: person.id,
        projectorKey: PROJECTOR_KEY,
        sourceRevision: options.sourceRevision || "",
        scopeKey: relationScopeKey(relation, predicate),
        validFrom: relation.startDate || null,
        validTo: relation.endDate || null,
        data: {
          role: relation.role || "",
          relationType: relation.relationType || ""
        }
      });
      assertions.push(assertion);
      evidence.push(createEvidence({
        assertionId: assertion.id,
        evidenceType: "domain_record",
        entryId: person.id,
        section: relation.data?.sourcePath === "sections.当前任职" ? "当前任职" : "关联公司",
        data: {
          path: relation.data?.sourcePath || "personProfile.companyRelations",
          role: relation.role || ""
        }
      }));
    }
  }
  return { projectorKey: PROJECTOR_KEY, nodes, assertions, evidence };
}

function authoritativeCompanyRelations(person = {}) {
  const rows = Array.isArray(person.personProfile?.companyRelations)
    ? person.personProfile.companyRelations
    : [];
  const byKey = new Map();
  for (const relation of rows) {
    const companyId = String(relation?.companyEntryId || relation?.companyId || "").trim();
    if (!companyId) continue;
    const key = [companyId, relationScopeKey(relation)].join(":");
    if (!byKey.has(key)) byKey.set(key, relation);
  }
  return Array.from(byKey.values());
}

function relationPredicate(relation = {}) {
  return relationPredicates(relation)[0];
}

function relationPredicates(relation = {}) {
  const role = String(relation.role || "");
  const relationType = String(relation.relationType || "");
  const predicates = [];
  if (relationType === "legacy_association") return ["person_associated_with_company"];
  if (/创始|founder/i.test(`${role} ${relationType}`)) predicates.push("person_founded_company");
  if (/past|former|history|曾任|历史/i.test(relationType) || relation.endDate) {
    predicates.push("person_past_role_at_company");
  } else {
    predicates.push("person_current_role_at_company");
  }
  return Array.from(new Set(predicates));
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
  authoritativeCompanyRelations,
  projectPersonCompanyRelations,
  relationPredicate,
  relationPredicates
};
