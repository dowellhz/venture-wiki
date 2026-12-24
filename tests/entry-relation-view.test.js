"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/entry-relation-view.js");

test("entry relation view renders navigable wiki targets with a concise relation label", () => {
  const view = create({
    escapeHtml: (value) => String(value)
  });
  const html = view.render({ id: "entry_report" }, {
    status: "loaded",
    payload: { total: 1 },
    groups: [{
      title: "直接关系",
      items: [{
        label: "提及公司",
        trustTier: "extracted",
        evidenceCount: 2,
        target: {
          label: "示例公司",
          type: "company",
          refType: "wiki_entry",
          refId: "entry_company"
        }
      }]
    }]
  });

  assert.match(html, /data-entry="entry_company"/);
  assert.match(html, /<strong>示例公司<\/strong>/);
  assert.match(html, /related-content-icon-company/);
  assert.match(html, /title="提及公司"/);
  assert.match(html, /class="company-similarity-item"/);
  assert.doesNotMatch(html, /entry-relation-label/);
  assert.doesNotMatch(html, /AI 提取/);
  assert.doesNotMatch(html, /2 条证据/);
  assert.doesNotMatch(html, /查看 2 条证据/);
});

test("entry relation view renders empty and error states", () => {
  const view = create();

  assert.equal(view.render({ id: "entry_1" }, {
    status: "loaded",
    payload: { total: 0 },
    groups: []
  }), "");
  assert.match(view.render({ id: "entry_1" }, {
    status: "error",
    error: new Error("服务不可用")
  }), /服务不可用/);
});

test("entry relation view keeps the precomputed relation placeholder invisible while loading", () => {
  const html = create().render({ id: "entry_1" }, { status: "loading" });

  assert.match(html, /id="entry-relations"/);
  assert.match(html, /data-entry-id="entry_1"/);
  assert.match(html, /hidden/);
  assert.doesNotMatch(html, /正在加载关联内容/);
});

test("entry relation view labels conflicted evidence instead of presenting it as ordinary support", () => {
  const view = create();
  const conflicted = view.render({ id: "entry_1" }, {
    status: "loaded",
    payload: { total: 1 },
    groups: [{
      title: "直接关系",
      items: [{
        label: "提及公司",
        trustTier: "extracted",
        evidenceCount: 2,
        supportCount: 2,
        conflictCount: 1,
        reviewStatus: "conflicted",
        target: { label: "示例公司", type: "company" }
      }]
    }]
  });

  assert.match(conflicted, /示例公司/);
  assert.match(conflicted, /证据存在冲突/);
});

test("entry relation view does not render a local graph", () => {
  const view = create();
  const html = view.render({ id: "entry_1" }, {
    status: "loaded",
    payload: { total: 1 },
    groups: [{
      title: "直接关系",
      items: [{ label: "引用来源", target: { label: "官网" }, evidenceCount: 1 }]
    }],
    graph: {
      nodes: [{ id: "entry_node", type: "company", label: "公司" }],
      edges: [{ id: "edge_1", from: "entry_node", to: "company_node" }]
    }
  });

  assert.doesNotMatch(html, /局部关系图/);
  assert.doesNotMatch(html, /data-research-graph-payload/);
});

test("entry relation view navigates overseas companies and exposes one authorized quote", () => {
  const html = create().render({ id: "entry_1" }, {
    status: "loaded",
    payload: { total: 1 },
    groups: [{
      title: "直接关系",
      items: [{
        label: "完成融资",
        trustTier: "authoritative",
        evidenceCount: 1,
        evidence: [{
          section: "本轮融资",
          quote: "Orderful 完成新一轮融资",
          url: "https://example.com/funding"
        }],
        target: { label: "Orderful", type: "company", refType: "us_company", refId: "us_orderful" }
      }]
    }]
  });

  assert.match(html, /data-us-company="us_orderful"/);
  assert.match(html, /<strong>Orderful<\/strong>/);
  assert.match(html, /related-content-icon-company/);
  assert.match(html, /title="完成融资"/);
  assert.doesNotMatch(html, /查看 1 条证据/);
  assert.match(html, /Orderful 完成新一轮融资/);
});

test("entry relation view shows the full server group total for a paged group", () => {
  const html = create().render({ id: "entry_1" }, {
    status: "loaded",
    payload: { total: 7 },
    groups: [{
      key: "entity_fact",
      title: "主体关系",
      total: 7,
      items: [{ label: "属于行业", target: { label: "机器人", type: "industry" } }]
    }]
  });

  assert.match(html, /<span>7 条<\/span>/);
});

test("entry relation view counts merged entity cards instead of raw relation facts", () => {
  const html = create().render({ id: "entry_1" }, {
    status: "loaded",
    payload: { total: 2 },
    groups: [{
      key: "incoming",
      title: "被哪些内容关联",
      items: [{
        label: "现任人物、创始人",
        evidenceCount: 2,
        target: { label: "郁振波", type: "person" }
      }]
    }]
  });

  assert.match(html, /class="count-pill">1<\/span>/);
  assert.doesNotMatch(html, /被哪些内容关联/);
  assert.doesNotMatch(html, /<span>1 条<\/span>/);
  assert.match(html, /<strong>郁振波<\/strong>/);
  assert.match(html, /现任人物、创始人/);
});

test("entry relation view keeps evidence collapsed without review controls", () => {
  const view = create({
    escapeHtml: (value) => String(value || "")
  });
  const html = view.render({ id: "entry_1", type: "公司" }, {
    status: "ready",
    payload: { total: 1 },
    groups: [{
      key: "outgoing",
      title: "直接关系",
      items: [{
        id: "relation_1",
        label: "竞争公司",
        target: { label: "同行公司", type: "company", refType: "wiki_entry", refId: "entry_2" },
        evidence: [{ quote: "证据一" }, { quote: "证据二" }],
        feedback: { decision: "dispute" }
      }]
    }]
  });

  assert.match(html, /<details class="entry-relation-explanation">/);
  assert.match(html, /<summary>依据<\/summary>/);
  assert.doesNotMatch(html, /data-relation-feedback/);
  assert.doesNotMatch(html, /data-relation-feedback-decision/);
  assert.doesNotMatch(html, /关系准确|关系不准确|暂不确定/);
});
