"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/entry-relation-view-model.js");

test("entry relation view model separates outgoing and incoming relations", () => {
  const viewModel = create();
  const groups = viewModel.buildGroups({
    outgoing: [{
      id: "relation_1",
      label: "提及公司",
      predicate: "report_mentions_company",
      trustTier: "extracted",
      displayEligible: true,
      evidence: [{ quote: "报告提及示例公司" }, { quote: "示例公司出现在重点企业名单" }],
      target: {
        label: "示例公司",
        type: "company",
        refType: "wiki_entry",
        refId: "entry_company"
      }
    }],
    incoming: [{
      id: "relation_2",
      label: "相关报告",
      predicate: "report_discusses_topic",
      trustTier: "extracted",
      displayEligible: true,
      evidenceCount: 2,
      evidence: [],
      target: {
        label: "行业报告",
        type: "report",
        refType: "wiki_entry",
        refId: "entry_report"
      }
    }]
  });

  assert.deepEqual(groups.map((group) => group.title), ["直接关系", "被哪些内容关联"]);
  assert.equal(groups[0].items[0].target.refId, "entry_company");
  assert.equal(groups[0].items[0].evidenceCount, 2);
  assert.equal(groups[0].items[0].evidence[0].quote, "报告提及示例公司");
  assert.equal(groups[1].items[0].label, "相关报告");
});

test("entry relation view model omits relations without a displayable target", () => {
  const viewModel = create();

  assert.deepEqual(viewModel.buildGroups({
    outgoing: [{ id: "relation_1", target: {} }]
  }), []);
});

test("entry relation view model omits funding events without a navigable detail target", () => {
  const viewModel = create();

  assert.deepEqual(viewModel.buildGroups({
    groups: {
      entity_fact: {
        total: 1,
        items: [{
          id: "company_funding_event",
          label: "完成融资",
          displayEligible: true,
          evidenceCount: 1,
          evidence: [{ quote: "Databricks raised $5B in a strategic funding round" }],
          target: {
            label: "Databricks · Strategicfundinground · $5B",
            type: "funding_event",
            refType: "us_funding_event",
            refId: "funding_event_1"
          }
        }]
      }
    }
  }), []);
});

test("entry relation view model uses server evidence count for redacted evidence", () => {
  const viewModel = create();
  const groups = viewModel.buildGroups({
    outgoing: [{
      id: "relation_1",
      label: "提及公司",
      displayEligible: true,
      evidence: [],
      evidenceCount: 3,
      target: { label: "示例公司", refType: "wiki_entry", refId: "company_1" }
    }]
  });

  assert.equal(groups[0].items[0].evidenceCount, 3);
  assert.deepEqual(groups[0].items[0].evidence, []);
});

test("entry relation view model preserves aggregation and review metadata", () => {
  const viewModel = create();
  const groups = viewModel.buildGroups({
    outgoing: [{
      id: "relation_1",
      label: "提及公司",
      supportCount: 2,
      conflictCount: 1,
      reviewStatus: "conflicted",
      displayEligible: true,
      sourceCoverage: { ownerCount: 3 },
      evidenceCount: 2,
      target: { label: "示例公司", refType: "wiki_entry", refId: "company_1" }
    }]
  });

  assert.equal(groups[0].items[0].supportCount, 2);
  assert.equal(groups[0].items[0].conflictCount, 1);
  assert.equal(groups[0].items[0].reviewStatus, "conflicted");
  assert.equal(groups[0].items[0].sourceCoverage.ownerCount, 3);
});

test("entry relation view model follows the server display decision", () => {
  const viewModel = create();

  assert.deepEqual(viewModel.buildGroups({
    outgoing: [{
      id: "relation_1",
      label: "提及公司",
      evidenceCount: 1,
      displayEligible: false,
      displayReason: "missing_verified_quote",
      target: { label: "证据不足公司", refType: "wiki_entry", refId: "company_1" }
    }]
  }), []);
});

test("entry relation view model fails closed when the server omits its display decision", () => {
  const viewModel = create();

  assert.deepEqual(viewModel.buildGroups({
    outgoing: [{
      id: "relation_1",
      label: "提及公司",
      evidenceCount: 3,
      target: { label: "未决公司", refType: "wiki_entry", refId: "company_1" }
    }]
  }), []);
});

test("entry relation view model does not recalculate independent source coverage", () => {
  const viewModel = create();

  assert.deepEqual(viewModel.buildGroups({
    outgoing: [{
      id: "relation_1",
      label: "融资关系",
      evidenceCount: 2,
      sourceCoverage: {
        sourceCount: 1,
        entryCount: 0,
        urlCount: 1,
        ownerCount: 1
      },
      displayEligible: false,
      displayReason: "insufficient_independent_evidence",
      target: { label: "融资事件", refType: "us_funding_event", refId: "event_1" }
    }]
  }), []);
});

test("entry relation view model groups items using server query groups", () => {
  const viewModel = create();
  const target = (label, refId) => ({
    label,
    refType: "wiki_entry",
    refId
  });
  const groups = viewModel.buildGroups({
    outgoing: [{
      id: "fact_1",
      label: "属于行业",
      queryGroup: "entity_fact",
      displayEligible: true,
      target: target("具身智能", "industry_1")
    }, {
      id: "content_1",
      label: "解读论文",
      queryGroup: "related_content",
      displayEligible: true,
      target: target("论文", "paper_1")
    }],
    incoming: [{
      id: "incoming_1",
      label: "相关招股书解读",
      queryGroup: "incoming_content",
      displayEligible: true,
      target: target("招股书解读", "report_1")
    }]
  });

  assert.deepEqual(groups.map((group) => group.title), [
    "主体关系",
    "相关内容",
    "被哪些内容覆盖"
  ]);
});

test("entry relation view model consumes independently paged server groups", () => {
  const viewModel = create();
  const groups = viewModel.buildGroups({
    groups: {
      entity_fact: {
        total: 7,
        page: { limit: 2, offset: 2, hasMore: true },
        items: [{
          id: "fact_1",
          label: "属于行业",
          displayEligible: true,
          target: { label: "机器人", refType: "wiki_entry", refId: "robotics" }
        }]
      }
    }
  });

  assert.equal(groups.length, 1);
  assert.equal(groups[0].key, "entity_fact");
  assert.equal(groups[0].total, 7);
  assert.equal(groups[0].page.offset, 2);
  assert.equal(groups[0].items[0].target.refId, "robotics");
});

test("entry relation view model merges multiple facts for the same target entity", () => {
  const viewModel = create();
  const groups = viewModel.buildGroups({
    incoming: [{
      id: "relation_current",
      label: "现任人物",
      predicate: "company_has_current_person",
      trustTier: "authoritative",
      displayEligible: true,
      evidenceCount: 2,
      evidence: [
        { id: "evidence_current_1", quote: "郁振波现任创始人兼 CEO" },
        { id: "evidence_current_2", quote: "公司资料列郁振波为 CEO" }
      ],
      target: {
        label: "郁振波",
        type: "person",
        refType: "wiki_entry",
        refId: "person_yuzhenbo"
      }
    }, {
      id: "relation_founder",
      label: "创始人",
      predicate: "company_has_founder",
      trustTier: "curated",
      displayEligible: true,
      evidenceCount: 2,
      evidence: [
        { id: "evidence_founder_1", quote: "郁振波为公司创始人" },
        { id: "evidence_founder_2", quote: "公司介绍列出创始人郁振波" }
      ],
      target: {
        label: "郁振波",
        type: "person",
        refType: "wiki_entry",
        refId: "person_yuzhenbo"
      }
    }]
  });

  assert.equal(groups.length, 1);
  assert.equal(groups[0].items.length, 1);
  assert.equal(groups[0].items[0].label, "现任人物、创始人");
  assert.deepEqual(groups[0].items[0].predicates, [
    "company_has_current_person",
    "company_has_founder"
  ]);
  assert.equal(groups[0].items[0].evidenceCount, 4);
  assert.equal(groups[0].items[0].trustTier, "authoritative");
});

test("entry relation view model does not let a weak fact borrow evidence from another predicate", () => {
  const viewModel = create();
  const target = {
    label: "郁振波",
    type: "person",
    refType: "wiki_entry",
    refId: "person_yuzhenbo"
  };
  const groups = viewModel.buildGroups({
    incoming: [{
      id: "relation_current",
      label: "现任人物",
      predicate: "person_current_role_at_company",
      evidenceCount: 2,
      displayEligible: true,
      target
    }, {
      id: "relation_founder",
      label: "创始人",
      predicate: "person_founded_company",
      evidenceCount: 1,
      displayEligible: false,
      target
    }]
  });

  assert.equal(groups[0].items.length, 1);
  assert.equal(groups[0].items[0].label, "现任人物");
  assert.deepEqual(groups[0].items[0].predicates, ["person_current_role_at_company"]);
});
