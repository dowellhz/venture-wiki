"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createMeetingPrepKnowledgeSource } = require("../meeting-prep/meeting-prep-knowledge-source.js");

test("meeting prep knowledge source composes readers around the resolved company", async () => {
  const source = createMeetingPrepKnowledgeSource({
    readers: {
      company: async () => ({ id: "company_1" }),
      leadership: async ({ company }) => [{ companyId: company.id }],
      industry: async () => ({ id: "industry_1" })
    }
  });
  const result = await source.load({ companyId: "company_1" });
  assert.equal(result.company.id, "company_1");
  assert.deepEqual(result.leadership, [{ companyId: "company_1" }]);
  assert.deepEqual(result.papers, []);
});

test("meeting prep knowledge source isolates optional reader failures", async () => {
  const source = createMeetingPrepKnowledgeSource({
    readers: {
      company: async () => ({ id: "company_1" }),
      leadership: async () => { throw new Error("person store unavailable"); }
    }
  });
  const result = await source.load({ companyId: "company_1" });
  assert.deepEqual(result.loadFailures, [{
    domain: "leadership",
    reason: "person store unavailable"
  }]);
});
