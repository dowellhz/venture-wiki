const assert = require("node:assert/strict");
const test = require("node:test");

const { _test } = require("../entry/wiki-search-service.js");

test("wiki search helpers compact text and resolve source titles", () => {
  assert.equal(_test.compactSearchText(" a  b \n c ", 4), "a b");
  const state = { sources: [{ id: "s1", title: "Stored source" }] };
  assert.equal(_test.sourceTitleForRow({ source_id: "s1", metadata: { sourceTitle: "Metadata" } }, state), "Metadata");
  assert.equal(_test.sourceTitleForRow({ source_id: "s1" }, state), "Stored source");
  assert.equal(_test.sourceTitleForRow({ source_id: "missing" }, state), "missing");
});

test("wiki search helpers hydrate vector rows by exact title and alias", () => {
  const state = { entries: [{ id: "e1", title: "Acme", aliases: ["Acme AI"] }] };
  assert.equal(_test.findEntryForVectorRow({ company_name: "Acme" }, state).id, "e1");
  assert.equal(_test.findEntryForVectorRow({ company_name: "Acme AI" }, state).id, "e1");
  assert.equal(_test.findEntryForVectorRow({ company_name: "Other" }, state), null);
  assert.equal(_test.findEntryForVectorRow({}, state), null);
});

test("wiki text fallback search prioritizes named matches and multi-key evidence", () => {
  const state = {
    entries: [
      { id: "e1", title: "Acme AI", type: "公司", summary: "robot platform", tags: ["automation"], sections: {}, sourceIds: ["s1"] },
      { id: "e2", title: "Other", type: "公司", summary: "Acme mentioned robot", sections: {} },
      {
        id: "e3",
        title: "Beta",
        aliases: "bad",
        type: "公司",
        summary: "robot only",
        searchDocument: "检索定位：生物制造平台",
        sections: {}
      }
    ],
    sources: [{ id: "s1", title: "Funding", summary: "Series A", path: "https://example.com" }]
  };
  assert.deepEqual(_test.fallbackEntrySearch(state, "", 10), []);
  const named = _test.fallbackEntrySearch(state, "Acme robot", 10);
  assert.deepEqual(named.map((item) => item.entryId), ["e1"]);
  const evidence = _test.fallbackEntrySearch({ ...state, entries: state.entries.slice(2) }, "robot missing", 10);
  assert.deepEqual(evidence, []);
  assert.deepEqual(
    _test.fallbackEntrySearch({ ...state, entries: state.entries.slice(2) }, "生物制造", 10)
      .map((item) => item.entryId),
    ["e3"]
  );
  assert.match(_test.entrySearchText(state.entries[0], state.sources), /Series A/);
});

test("US company fallback search handles aliases multi-key filtering and malformed input", () => {
  const records = [
    { id: "us_1", nameEn: "Acme AI", oneLinerZh: "机器人平台", tags: ["automation"], sections: { 产品: "robot arm" } },
    { companyId: "us_2", companyName: "Beta", descriptionEn: "health platform" },
    null,
    { title: "Missing id", summary: "Acme" }
  ];
  assert.deepEqual(_test.fallbackUsCompanySearch(records, "", 10), []);
  assert.deepEqual(_test.fallbackUsCompanySearch({}, "Acme", 10), []);
  const acme = _test.fallbackUsCompanySearch(records, "Acme robot", 10);
  assert.equal(acme.length, 1);
  assert.equal(acme[0].usCompanyId, "us_1");
  assert.equal(acme[0].type, "US公司");
  assert.equal(_test.companyTitle(records[1]), "Beta");
  assert.match(_test.usCompanySearchText(records[0]), /robot arm/);
});
