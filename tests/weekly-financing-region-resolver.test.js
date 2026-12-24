"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  resolveCnCandidateRegion,
  resolveEntryRegion
} = require("../weekly-financing/region-resolver.js");

test("weekly financing region resolver preserves explicit China evidence", () => {
  const result = resolveCnCandidateRegion({
    companyName: "示例科技",
    country: "中国",
    headquarters: "上海"
  });

  assert.equal(result.region, "CN");
  assert.equal(result.countryCode, "CN");
});

test("weekly financing region resolver preserves explicit overseas evidence", () => {
  const result = resolveEntryRegion({
    title: "Acme AI",
    companyIntroData: {
      basicInfo: {
        总部地址: "Berlin, Germany"
      }
    }
  });

  assert.equal(result.region, "OVERSEAS");
});

test("weekly financing region resolver catches foreign IT Juzi candidates without China evidence", () => {
  const result = resolveCnCandidateRegion({
    companyName: "Acme AI",
    financingAmount: "$20 million",
    summary: "Acme AI raised a Series B round."
  }, null, [], {
    companyName: "Acme AI",
    sourceUrls: ["https://www.itjuzi.com/investevent/123"]
  });

  assert.equal(result.region, "OTHER");
  assert.equal(result.confidence, "medium");
});

test("weekly financing region resolver keeps conservative defaults for ambiguous records", () => {
  assert.deepEqual(resolveCnCandidateRegion({ companyName: "未知项目" }), {
    region: "CN",
    confidence: "low",
    reason: "中文融资雷达候选默认归属"
  });
  assert.deepEqual(resolveEntryRegion({ title: "Unknown" }, [], { defaultRegion: "OVERSEAS" }), {
    region: "OVERSEAS",
    confidence: "low",
    reason: "入库来源默认归属"
  });
});

test("weekly financing region resolver requires every foreign-candidate safeguard", () => {
  const baseCandidate = {
    companyName: "Acme AI",
    financingAmount: "$20 million",
    summary: "Acme AI raised a Series B round."
  };

  assert.equal(resolveCnCandidateRegion({
    ...baseCandidate,
    companyName: "示例科技"
  }, null, [], {
    companyName: "示例科技",
    sourceUrls: ["https://www.itjuzi.com/investevent/123"]
  }).region, "CN");

  assert.equal(resolveCnCandidateRegion({
    ...baseCandidate,
    summary: "Acme AI 是一家中国人工智能公司，总部位于上海。"
  }, null, [], {
    sourceUrls: ["https://www.itjuzi.com/investevent/123"]
  }).region, "CN");

  assert.equal(resolveCnCandidateRegion({
    companyName: "Acme AI",
    summary: "Acme AI raised a Series B round."
  }, null, [], {
    sourceUrls: ["https://www.itjuzi.com/investevent/123"]
  }).region, "CN");

  assert.equal(resolveCnCandidateRegion(baseCandidate, null, [], {
    sourceUrls: ["https://example.com/investevent/123"]
  }).region, "CN");
});

test("weekly financing region resolver reads entry fallbacks and related source titles", () => {
  const result = resolveEntryRegion({
    title: "Acme AI",
    companyIntroData: null,
    formattedSections: {
      公司基本信息: {
        fields: {
          总部地址: "Toronto, Canada",
          所属行业: "Artificial Intelligence"
        }
      }
    },
    sections: {
      产品与服务: "Enterprise AI software",
      公司定位: "Canadian enterprise AI provider"
    }
  }, [{
    title: "Acme AI expands Toronto headquarters",
    sourceTitle: "Canadian technology company profile"
  }]);

  assert.equal(result.region, "OVERSEAS");
  assert.equal(result.countryCode, "CA");
  assert.ok(result.reason);
});

test("weekly financing region resolver reads canonical company identity headquarters", () => {
  const result = resolveEntryRegion({
    title: "北极智源",
    companyIdentity: { headquarters: "新加坡" }
  });

  assert.equal(result.region, "OVERSEAS");
  assert.equal(result.countryCode, "SG");
});

test("weekly financing region resolver maps classifier metadata for explicit regions", () => {
  const china = resolveEntryRegion({
    title: "示例科技",
    companyIntroData: { basicInfo: { 总部地址: "北京市" } }
  });
  const overseas = resolveCnCandidateRegion({
    companyName: "Acme GmbH",
    country: "Germany",
    description: "German software company"
  });

  assert.equal(china.region, "CN");
  assert.equal(china.countryName, "中国");
  assert.equal(overseas.region, "OVERSEAS");
  assert.equal(overseas.countryCode, "DE");
});

test("weekly financing region resolver tolerates every supported input shape", () => {
  const entry = {
    title: "Fallback Entry",
    summary: "Entry summary",
    description: "Entry description",
    businessOverview: "Enterprise software",
    industry: "Software",
    sections: {
      公司基本信息: "注册地：Singapore",
      公司简介: "A Singapore software company",
      公司定位: "Enterprise software provider",
      产品与服务: "Cloud software"
    }
  };
  const variants = [
    { name: "Name Fallback", amount: "EUR 2 million", investors: ["Fund A"] },
    { title: "Title Fallback", financingAmount: "GBP 3 million", business: "Cloud service" },
    { companyName: "Company Fallback", amount: "CAD 4 million", industry: "SaaS" },
    {}
  ];

  for (const candidate of variants) {
    const result = resolveCnCandidateRegion(candidate, entry, [{
      title: "Singapore company profile",
      sourceTitle: "Company source"
    }], {
      sourceUrls: []
    });
    assert.ok(["CN", "OVERSEAS", "OTHER"].includes(result.region));
  }

  assert.ok(resolveCnCandidateRegion().region);
  assert.ok(resolveEntryRegion().region);
  assert.ok(resolveEntryRegion({
    companyName: "Company Name Fallback",
    description: "US software company",
    sections: { 产品与服务: "Cloud service" }
  }, []).region);
  assert.ok(resolveEntryRegion({
    name: "Name Fallback",
    formattedSections: {
      公司基本信息: { fields: { 注册地: "London, UK" } }
    }
  }, []).region);
});
