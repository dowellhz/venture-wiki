"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  classifyPersonSourceAuthority,
  hasAuthoritativePersonSources,
  sourceHost
} = require("../person/research/person-source-authority-service.js");

test("person source authority recognizes institutional, publication and patent primary sources", () => {
  assert.deepEqual(
    classifyPersonSourceAuthority({ url: "https://sustech.edu.cn/zh/faculties/yupeiyuan.html" }),
    { kind: "official_institution", level: "primary", score: 4 }
  );
  assert.equal(
    classifyPersonSourceAuthority({ url: "https://patents.google.com/patent/CN116646027A/zh" }).kind,
    "patent_registry"
  );
  assert.equal(
    classifyPersonSourceAuthority({ url: "https://www.science.org/doi/10.1126/example" }).kind,
    "publication_primary"
  );
  assert.equal(hasAuthoritativePersonSources([
    { url: "https://example.com/blog" },
    { url: "https://orcid.org/0000-0000-0000-0000" }
  ]), true);
});

test("person source authority distinguishes company, profile, media and weak sources", () => {
  assert.deepEqual(
    classifyPersonSourceAuthority({
      url: "https://company.example/team",
      sourceType: "official_company"
    }),
    { kind: "official_company", level: "strong", score: 3 }
  );
  assert.equal(
    classifyPersonSourceAuthority({ sourceUrl: "https://www.linkedin.com/in/example" }).kind,
    "professional_profile"
  );
  assert.equal(
    classifyPersonSourceAuthority({ url: "https://www.reuters.com/world/example" }).kind,
    "recognized_media"
  );
  assert.equal(
    classifyPersonSourceAuthority({ url: "https://faculty.example.edu.cn/profile" }).kind,
    "official_institution"
  );
  assert.equal(
    classifyPersonSourceAuthority({ url: "https://profiles.lbl.gov/example" }).kind,
    "official_institution"
  );
  assert.deepEqual(
    classifyPersonSourceAuthority({ url: "https://example.com/profile" }),
    { kind: "public_web", level: "weak", score: 1 }
  );
  assert.deepEqual(
    classifyPersonSourceAuthority({ url: "not a URL" }),
    { kind: "public_web", level: "weak", score: 1 }
  );
  assert.deepEqual(
    classifyPersonSourceAuthority(),
    { kind: "unknown", level: "unknown", score: 0 }
  );
  assert.equal(sourceHost("https://www.UCLA.edu/faculty/example"), "ucla.edu");
  assert.equal(sourceHost("invalid"), "");
});

test("authoritative source detection accepts preclassified sources and rejects weak evidence", () => {
  assert.equal(hasAuthoritativePersonSources([
    { authority: { kind: "official_company", level: "strong", score: 3 } }
  ]), true);
  assert.equal(hasAuthoritativePersonSources([
    { url: "https://example.com/blog" },
    { authority: { kind: "recognized_media", level: "supporting", score: 2 } }
  ]), false);
  assert.equal(hasAuthoritativePersonSources(), false);
});
