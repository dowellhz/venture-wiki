const assert = require("node:assert/strict");
const test = require("node:test");

const {
  applyExactSourceExistingCompanyMatch,
  applyExistingCompanyMatch,
  findUsCandidateExistingCompanyMatches,
  normalizeDomain,
  normalizeName
} = require("../us-company/existing-company-match-service.js");

test("existing company matcher terminally links a uniquely owned funding source URL", () => {
  const candidate = {
    id: "new-hadrian-event",
    nameEn: "Hadrian",
    status: "evidence_pending",
    enrichmentStatus: "pending",
    sourceUrl: "https://techcrunch.com/2026/08/06/hadrian-raises/?utm_source=radar"
  };
  const linked = applyExactSourceExistingCompanyMatch(candidate, [{
    id: "hadrian",
    type: "US公司",
    title: "Hadrian",
    sourceUrls: ["https://techcrunch.com/2026/08/06/hadrian-raises"]
  }], { now: "2026-08-07T00:00:00.000Z" });

  assert.equal(linked.status, "linked_existing");
  assert.equal(linked.matchStatus, "linked_existing");
  assert.equal(linked.linkedEntryId, "hadrian");
  assert.equal(linked.matchBasis, "exact_source_url");
  assert.equal(linked.enrichmentStatus, "skipped_existing_source");
  assert.deepEqual(linked.matchedSourceUrls, ["https://techcrunch.com/2026/08/06/hadrian-raises"]);
});

test("existing company matcher does not auto-link an ambiguously owned source URL", () => {
  const candidate = { sourceUrl: "https://news.example/shared" };
  const entries = ["one", "two"].map((id) => ({
    id,
    type: "US公司",
    title: id,
    sourceUrls: ["https://news.example/shared"]
  }));
  assert.equal(applyExactSourceExistingCompanyMatch(candidate, entries), candidate);
});

test("existing company matcher does not treat a roundup URL as cross-company ownership", () => {
  const candidate = {
    id: "simile",
    nameEn: "Simile",
    sourceUrl: "https://news.example/funding-roundup"
  };
  const entry = {
    id: "antares",
    type: "US公司",
    title: "Antares",
    sourceUrls: ["https://news.example/funding-roundup"]
  };

  assert.deepEqual(findUsCandidateExistingCompanyMatches(candidate, [entry]), []);
  assert.equal(applyExactSourceExistingCompanyMatch(candidate, [entry]), candidate);
});

test("existing company matcher ignores unsupported and empty records", () => {
  const matches = findUsCandidateExistingCompanyMatches({}, [
    null,
    { id: "person", type: "人物", title: "Acme" },
    { id: "empty", type: "公司" }
  ]);
  assert.deepEqual(matches, []);
});

test("existing company matcher collects every domain and alias location", () => {
  const entry = {
    id: "entry_1",
    type: "公司",
    title: "艾克米",
    website: "https://other.example",
    sections: { 公司官网: "acme.ai" },
    aliases: ["Acme Incorporated"],
    englishAliases: ["Acme AI"],
    companyIntroData: { basicInfo: { website: "https://www.acme.ai", aliases: ["Acme Labs"] } }
  };
  const match = findUsCandidateExistingCompanyMatches({ nameEn: "Acme AI Inc.", domain: "www.acme.ai" }, [entry])[0];
  assert.equal(match.domainMatched, true);
  assert.equal(match.nameScore, 1);
  assert.equal(match.score, 0.97);
  assert.deepEqual(match.reasons, ["官网 domain 精确匹配", "英文名/别名高度相似"]);
});

test("existing company matcher distinguishes high partial and fuzzy name confidence", () => {
  const entries = [
    { id: "exact", type: "US公司", title: "Acme Artificial Intelligence" },
    { id: "partial", type: "公司", title: "Acme Artificial Intelligence Labs" },
    { id: "fuzzy", type: "公司", title: "Acme Artificiax" },
    { id: "different", type: "公司", title: "Beta Robotics" }
  ];
  const matches = findUsCandidateExistingCompanyMatches({ companyName: "Acme Artificial Intelligence" }, entries);
  assert.equal(matches[0].entryId, "exact");
  assert.equal(matches[0].score, 0.72);
  assert(matches.some((item) => item.entryId === "partial" && item.reasons.includes("英文名/别名相似")));
  assert.equal(matches.some((item) => item.entryId === "different"), false);
});

test("existing company matcher sorts caps and rounds candidates", () => {
  const entries = Array.from({ length: 8 }, (_, index) => ({
    id: `entry_${index}`,
    type: "公司",
    title: index === 0 ? "Acme" : `Acme ${index}`,
    website: index < 3 ? "acme.ai" : ""
  }));
  const matches = findUsCandidateExistingCompanyMatches({ nameEn: "Acme", website: "https://acme.ai" }, entries);
  assert.equal(matches.length, 5);
  assert.equal(matches[0].score, 0.97);
  assert(matches[0].score >= matches.at(-1).score);
});

test("existing company match applies no-match possible duplicate and linked states", () => {
  const entry = { id: "entry_1", type: "公司", title: "Acme AI" };
  assert.deepEqual(applyExistingCompanyMatch({ id: "candidate" }, []), {
    id: "candidate",
    matchStatus: "no_match",
    matchCandidates: []
  });
  const possible = applyExistingCompanyMatch({ nameEn: "Acme AI" }, [entry], { autoLinkMinConfidence: 0.9 });
  assert.equal(possible.matchStatus, "possible_duplicate");
  assert.equal(possible.linkedEntryId, undefined);
  const linked = applyExistingCompanyMatch({ nameEn: "Acme AI" }, [entry], { autoLinkMinConfidence: 0.7 });
  assert.equal(linked.matchStatus, "linked_existing_candidate");
  assert.equal(linked.linkedEntryId, "entry_1");
});

test("existing company match normalizers handle suffix punctuation and invalid domains", () => {
  assert.equal(normalizeName(" ACME, Inc. "), "acme");
  assert.equal(normalizeName("Example Company Limited"), "example");
  assert.equal(normalizeName(null), "");
  assert.equal(normalizeDomain("WWW.Acme.AI/path"), "acme.ai");
  assert.equal(normalizeDomain("not a host"), "");
  assert.equal(normalizeDomain(""), "");
});
