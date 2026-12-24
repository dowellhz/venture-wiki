"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createRelationQueryService } = require("../content-relation/relation-query-service.js");

test("relation query resolves report ids through an exact typed concept", async () => {
  let received = null;
  const service = createRelationQueryService({
    repository: {
      readReportEntryIdsByConcept: async (options) => {
        received = options;
        return ["report_1"];
      }
    }
  });

  const result = await service.findReportEntriesByConcept({
    nodeType: "technology",
    key: "  World   Model ",
    limit: 25
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.entryIds, ["report_1"]);
  assert.deepEqual(received, {
    displayType: "technology",
    normalizedKey: "world model",
    predicate: "report_mentions_technology",
    limit: 25
  });
});

test("relation query rejects unsupported graph node types", async () => {
  const service = createRelationQueryService({
    repository: {
      readReportEntryIdsByConcept: async () => {
        throw new Error("must not query");
      }
    }
  });

  const result = await service.findReportEntriesByConcept({
    nodeType: "company",
    key: "示例公司"
  });

  assert.equal(result.ok, false);
  assert.deepEqual(result.entryIds, []);
});

test("relation query excludes external sources and radar candidates defensively", async () => {
  const service = createRelationQueryService({
    repository: {
      readEntityRelations: async () => [{
        id: "source_relation",
        predicate: "entry_uses_source",
        subject: { id: "entry", type: "report", refType: "wiki_entry", refId: "entry_1" },
        object: { id: "source", type: "source", refType: "source", refId: "source_1" }
      }, {
        id: "radar_relation",
        predicate: "report_mentions_company",
        subject: { id: "entry", type: "report", refType: "wiki_entry", refId: "entry_1" },
        object: { id: "radar", type: "company", refType: "radar_candidate", refId: "candidate_1" }
      }]
    }
  });

  const result = await service.getEntityRelations({
    refType: "wiki_entry",
    refId: "entry_1"
  });

  assert.equal(result.total, 0);
  assert.match(result.revision, /^crv_/);
  assert.deepEqual(result.outgoing, []);
});

test("relation query redacts evidence details by default while preserving the count", async () => {
  const service = createRelationQueryService({
    repository: {
      readEntityRelations: async () => [{
        id: "relation_1",
        predicate: "report_mentions_company",
        subject: { refType: "wiki_entry", refId: "entry_1", label: "报告" },
        object: { refType: "wiki_entry", refId: "company_1", label: "公司" },
        evidence: [{
          id: "evidence_1",
          sourceId: "source_1",
          url: "https://private.example/source",
          quote: "受限原文",
          data: { archiveFile: "private.html" }
        }]
      }]
    }
  });

  const result = await service.getEntityRelations({
    refType: "wiki_entry",
    refId: "entry_1"
  });

  assert.equal(result.ok, true);
  assert.equal(result.outgoing[0].evidenceCount, 1);
  assert.equal(result.outgoing[0].evidenceRedacted, true);
  assert.deepEqual(result.outgoing[0].evidence, []);
  assert.equal(JSON.stringify(result).includes("private.example"), false);
  assert.equal(JSON.stringify(result).includes("受限原文"), false);
});

test("relation query includes complete evidence details when explicitly authorized", async () => {
  const evidence = [{ id: "evidence_1", sourceId: "source_1", quote: "原文" }];
  const service = createRelationQueryService({
    repository: {
      readEntityRelations: async () => [{
        id: "relation_1",
        predicate: "report_mentions_company",
        subject: { refType: "wiki_entry", refId: "entry_1", label: "报告" },
        object: { refType: "wiki_entry", refId: "company_1", label: "公司" },
        evidence
      }]
    }
  });

  const result = await service.getEntityRelations({
    refType: "wiki_entry",
    refId: "entry_1",
    includeEvidenceDetails: true
  });

  assert.deepEqual(result.outgoing[0].evidence, evidence);
  assert.equal(result.outgoing[0].evidenceCount, 1);
  assert.equal(result.outgoing[0].evidenceRedacted, false);
});

test("relation query derives display policy and content groups on the server", async () => {
  const service = createRelationQueryService({
    repository: {
      readEntityRelations: async () => [{
        id: "relation_1",
        predicate: "report_profiles_company",
        trustTier: "authoritative",
        subject: {
          id: "report_node",
          refType: "wiki_entry",
          refId: "report_1",
          label: "招股书解读"
        },
        object: {
          id: "company_node",
          refType: "wiki_entry",
          refId: "company_1",
          label: "示例公司"
        },
        evidence: [{
          evidenceType: "domain_record",
          entryId: "report_1"
        }]
      }]
    }
  });

  const reportResult = await service.getEntityRelations({
    refType: "wiki_entry",
    refId: "report_1"
  });
  const companyResult = await service.getEntityRelations({
    refType: "wiki_entry",
    refId: "company_1"
  });

  assert.equal(reportResult.outgoing[0].queryGroup, "related_content");
  assert.equal(reportResult.outgoing[0].displayEligible, true);
  assert.equal(reportResult.outgoing[0].visibilityPolicy, "domain_record");
  assert.equal(reportResult.outgoing[0].sourceSubtype, "prospectus_analysis");
  assert.equal(companyResult.incoming[0].queryGroup, "incoming_content");
  assert.equal(companyResult.displayEligibleTotal, 1);
});

test("relation query returns one aggregated edge for assertions from multiple owners", async () => {
  const base = {
    predicate: "report_mentions_company",
    trustTier: "extracted",
    acceptanceMode: "auto_accepted",
    subject: { id: "report_node", refType: "wiki_entry", refId: "entry_1", label: "报告" },
    object: { id: "company_node", refType: "wiki_entry", refId: "company_1", label: "公司" },
    evidence: []
  };
  const service = createRelationQueryService({
    repository: {
      readEntityRelations: async () => [
        { ...base, id: "assertion_1", ownerType: "wiki_entry", ownerId: "entry_1" },
        { ...base, id: "assertion_2", ownerType: "source", ownerId: "source_1" }
      ]
    }
  });

  const result = await service.getEntityRelations({
    refType: "wiki_entry",
    refId: "entry_1"
  });

  assert.equal(result.total, 1);
  assert.equal(result.outgoing[0].supportCount, 2);
  assert.equal(result.outgoing[0].sourceCoverage.ownerCount, 2);
});

test("entity graph query applies server-side node and edge limits", async () => {
  const service = createRelationQueryService({
    repository: {
      readEntityRelations: async () => [{
        id: "relation_1",
        predicate: "report_mentions_company",
        subject: { id: "entry_node", refType: "wiki_entry", refId: "entry_1", label: "报告" },
        object: { id: "company_node", refType: "wiki_entry", refId: "company_1", label: "公司" },
        evidence: []
      }]
    }
  });

  const result = await service.getEntityGraph({
    refType: "wiki_entry",
    refId: "entry_1",
    nodeLimit: 2,
    edgeLimit: 1
  });

  assert.equal(result.ok, true);
  assert.equal(result.nodes.length, 2);
  assert.equal(result.edges.length, 1);
  assert.deepEqual(result.limits, { nodeLimit: 2, edgeLimit: 1 });
});

test("entity relation query paginates aggregated direct relations", async () => {
  const service = createRelationQueryService({
    repository: {
      readEntityRelations: async () => [1, 2, 3].map((index) => ({
        id: `relation_${index}`,
        predicate: "report_mentions_company",
        subject: { id: "entry_node", refType: "wiki_entry", refId: "entry_1", label: "报告" },
        object: { id: `company_node_${index}`, refType: "wiki_entry", refId: `company_${index}`, label: `公司 ${index}` },
        evidence: []
      }))
    }
  });

  const result = await service.getEntityRelations({
    refType: "wiki_entry",
    refId: "entry_1",
    limit: 1,
    offset: 1
  });

  assert.equal(result.outgoing[0].object.refId, "company_2");
  assert.deepEqual(result.page, {
    limit: 1,
    offset: 1,
    returned: 1,
    displayEligibleReturned: 0,
    directTotal: 3,
    hasMore: true
  });
});

test("entity relation query paginates each presentation group independently", async () => {
  const service = createRelationQueryService({
    repository: {
      readEntityRelations: async () => [
        ...[1, 2, 3].map((index) => ({
          id: `fact_${index}`,
          predicate: "company_classified_as_industry",
          subject: { id: "company_node", refType: "wiki_entry", refId: "company_1", label: "公司" },
          object: { id: `industry_node_${index}`, refType: "industry", refId: `industry_${index}`, label: `行业 ${index}` },
          evidence: [{ evidenceType: "domain_record" }]
        })),
        {
          id: "incoming_1",
          predicate: "report_mentions_company",
          subject: { id: "report_node", refType: "wiki_entry", refId: "report_1", label: "报告" },
          object: { id: "company_node", refType: "wiki_entry", refId: "company_1", label: "公司" },
          evidence: [{ quote: "报告明确提及公司" }]
        }
      ]
    }
  });

  const result = await service.getEntityRelations({
    refType: "wiki_entry",
    refId: "company_1",
    groupLimit: 1,
    groupOffsets: { entity_fact: 1, incoming_content: 0 }
  });

  assert.equal(result.groups.entity_fact.items[0].target.refId, "industry_2");
  assert.deepEqual(result.groups.entity_fact.page, {
    limit: 1,
    offset: 1,
    returned: 1,
    hasMore: true
  });
  assert.equal(result.groups.incoming_content.items[0].target.refId, "report_1");
  assert.equal(result.groups.incoming_content.total, 1);
});

test("two-hop entity graph expands canonical first-hop neighbours within limits", async () => {
  const calls = [];
  const service = createRelationQueryService({
    repository: {
      readEntityRelations: async ({ refId }) => {
        calls.push(refId);
        if (refId === "entry_1") {
          return [{
            id: "relation_1",
            predicate: "report_mentions_company",
            subject: { id: "entry_node", refType: "wiki_entry", refId: "entry_1", label: "报告" },
            object: { id: "company_node", refType: "wiki_entry", refId: "company_1", label: "公司" },
            evidence: []
          }];
        }
        return [{
          id: "relation_2",
          predicate: "person_current_role_at_company",
          subject: { id: "person_node", refType: "wiki_entry", refId: "person_1", label: "人物" },
          object: { id: "company_node", refType: "wiki_entry", refId: "company_1", label: "公司" },
          evidence: []
        }];
      }
    }
  });

  const result = await service.getEntityGraph({
    refType: "wiki_entry",
    refId: "entry_1",
    depth: 2,
    nodeLimit: 10,
    edgeLimit: 10
  });

  assert.deepEqual(calls, ["entry_1", "company_1"]);
  assert.equal(result.depth, 2);
  assert.equal(result.nodes.some((item) => item.id === "person_node"), true);
  assert.equal(result.edges.length, 2);
});
