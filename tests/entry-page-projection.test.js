const assert = require("node:assert/strict");
const test = require("node:test");
const { projectCompanyEntryForPage } = require("../shared/entry-page-projection.js");

test("company page keeps evidence and fallback excerpts without changing the full record", () => {
  const sources = [
    { id: "s1", quote: "quoted", originalExcerpt: "original" },
    { id: "s2", quote: " ", originalExcerpt: "only evidence" }
  ];
  const entry = {
    companyProfile: { data: 1 }, claims: ["a"], sections: { CEO: "example" },
    fieldEvidence: [{ sources, fieldKey: "CEO" }, { status: "missing" }]
  };
  const full = structuredClone(entry);
  assert.deepEqual(projectCompanyEntryForPage(entry), {
    sections: entry.sections,
    fieldEvidence: [
      { fieldKey: "CEO", sources: [{ id: "s1", quote: "quoted" }, sources[1]] },
      { status: "missing" }
    ]
  });
  assert.deepEqual(entry, full);
});
