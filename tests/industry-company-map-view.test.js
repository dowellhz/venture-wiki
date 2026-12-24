"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { create } = require("../frontend/industry-company-map-view.js");

test("industry company map renders evidence-backed companies as a compact list", () => {
  const view = create({ escapeHtml: (value) => String(value || "") });
  const html = view.render({ id: "industry_1", type: "行业" }, {
    outgoing: [{
      target: { type: "company", refType: "wiki_entry", refId: "company_1", label: "智谱" },
      evidenceCount: 3,
      supportCount: 2,
      confidence: 0.9
    }, {
      target: { type: "company", refType: "wiki_entry", refId: "company_2", label: "单证据公司" },
      evidenceCount: 1
    }],
    incoming: [{
      target: { type: "company", refType: "us_company", refId: "us_1", label: "OpenAI" },
      evidenceCount: 2,
      supportCount: 1
    }]
  });

  assert.match(html, /行业公司/);
  assert.match(html, /data-entry="company_1"/);
  assert.match(html, /data-us-company="us_1"/);
  assert.doesNotMatch(html, /单证据公司/);
  assert.doesNotMatch(html, /cytoscape|canvas|局部关系图/);
});
