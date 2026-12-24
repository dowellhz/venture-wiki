const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createCompanyNameNormalizer,
  normalizeCompanyName,
  normalizeCompanyLookupName,
  normalizeEntryCompanyLookupName,
  normalizeUsCompanyLookupName,
  normalizeUsCompanyIdentityName,
  normalizeCompactCompanyName,
  normalizeCompanyDisplayName,
  cleanUsCompanyDisplayName,
  stripCompanySuffix,
  stripEnglishCompanySuffix
} = require("../shared/company-name-normalizer.js");

test("company name normalizer supports configurable shared lookup rules", () => {
  const normalizer = createCompanyNameNormalizer({
    lowercase: true,
    stripParentheses: true,
    stripChineseSuffix: true,
    punctuation: "entry"
  });
  assert.equal(normalizer.normalize("北京星辰天合科技股份有限公司（已注销）"), "星辰天合");
});

test("main company lookup preserves existing CN alias semantics", () => {
  assert.equal(normalizeCompanyLookupName("北京星辰天合科技股份有限公司"), "星辰天合");
  assert.equal(normalizeCompanyLookupName("https://www.xsky.com"), "xsky");
  assert.notEqual(normalizeCompanyLookupName("Omen AI Inc."), normalizeCompanyLookupName("Omen AI"));
});

test("entry lookup handles legacy frontend cleanup cases", () => {
  assert.equal(normalizeEntryCompanyLookupName("Manner咖啡"), "manner");
  assert.equal(normalizeEntryCompanyLookupName("星环科技（已注销）"), "星环");
});

test("US lookup and identity presets strip legal suffixes only where intended", () => {
  assert.equal(normalizeUsCompanyLookupName("Omen AI Inc."), normalizeUsCompanyLookupName("Omen AI"));
  assert.equal(normalizeUsCompanyIdentityName("Omen AI Inc."), "omen ai");
  assert.equal(normalizeUsCompanyIdentityName("Omen AI"), "omen ai");
  assert.equal(normalizeUsCompanyIdentityName("Anthropic, PBC"), "anthropic pbc");
  assert.equal(normalizeUsCompanyIdentityName("Acme Software"), "acme software");
});

test("compact and display presets cover radar and digest names", () => {
  assert.equal(normalizeCompactCompanyName("星环科技（融资） https://example.com"), "星环科技");
  assert.equal(normalizeCompanyDisplayName("Omen.AI | Funding News"), "Omen AI");
  assert.equal(cleanUsCompanyDisplayName("Exclusive: Omen AI raises $10M"), "Omen AI");
});

test("fact-audit identity normalization covers punctuation and legal-name boundaries", () => {
  assert.equal(normalizeCompanyName("ＡCME’s Labs", {
    normalizeUnicode: true,
    removeApostrophes: true,
    punctuation: "identity"
  }), "acmes labs");
  assert.equal(normalizeCompanyName("ACME—AI", {
    lowercase: false,
    punctuation: "preserve"
  }), "ACME—AI");
  assert.equal(normalizeCompanyName("Acme—AI", { punctuation: false }), "acme—ai");
  assert.equal(normalizeCompanyName("Acme—AI", { punctuation: "preserve" }), "acme—ai");
  assert.equal(normalizeCompanyName("Acme.AI https://example.com", { punctuation: "compact" }), "acmeai");
  assert.equal(normalizeCompanyName("星环 科技", { punctuation: "entry" }), "星环科技");
  assert.equal(normalizeCompanyName(""), "");
});

test("fact-audit company suffix normalization removes repeated CN and overseas legal forms", () => {
  assert.equal(stripCompanySuffix("北京市星环科技股份有限公司"), "星环");
  assert.equal(stripCompanySuffix(""), "");
  assert.equal(stripEnglishCompanySuffix("Acme Technologies LLC"), "Acme");
  assert.equal(stripEnglishCompanySuffix(""), "");
});
