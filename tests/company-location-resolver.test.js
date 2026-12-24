"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { resolveCompanyLocation } = require("../shared/company-location-resolver.js");

test("resolveCompanyLocation maps expanded Chinese provinces and cities", () => {
  assert.equal(resolveCompanyLocation("浙江省嘉兴市桐乡市")?.countryCode, "CN");
  assert.equal(resolveCompanyLocation("Hefei, Anhui")?.countryCode, "CN");
});

test("resolveCompanyLocation maps overseas countries and cities", () => {
  assert.equal(resolveCompanyLocation("哥伦比亚")?.countryCode, "CO");
  assert.equal(resolveCompanyLocation("Prague, Czech Republic")?.countryCode, "CZ");
  assert.equal(resolveCompanyLocation("Los Angeles")?.countryCode, "US");
  assert.equal(resolveCompanyLocation("旧金山")?.countryCode, "US");
});

test("resolveCompanyLocation keeps a structured latin address as overseas with country pending", () => {
  assert.deepEqual(resolveCompanyLocation("Kigali Innovation District"), {
    countryCode: "OTHER",
    countryName: "海外（国家待确认）",
    evidence: "Kigali Innovation District",
    confidence: "medium"
  });
  assert.equal(resolveCompanyLocation("未提供"), null);
});
