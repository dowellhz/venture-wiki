"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  COMPANY_PROFILE_V2_MODES,
  applyCompanyProfileMode,
  normalizeCompanyProfileV2Mode
} = require("../shared-company/company-profile-mode-service.js");
const {
  applyCompanyProfileProjection
} = require("../company/company-profile-adapter.js");
const {
  applyUsCompanyProfileProjection
} = require("../us-company/us-company-profile-adapter.js");

function companyRecord() {
  return {
    id: "company_mode_1",
    type: "公司",
    title: "模式测试公司",
    updatedAt: "2026-07-26T00:00:00.000Z",
    sections: {
      公司简介: "提供企业数据服务。",
      产品与服务: "企业数据平台。"
    }
  };
}

test("company profile mode normalizer fails closed to off", () => {
  assert.equal(normalizeCompanyProfileV2Mode("shadow"), COMPANY_PROFILE_V2_MODES.SHADOW);
  assert.equal(normalizeCompanyProfileV2Mode("WRITE"), COMPANY_PROFILE_V2_MODES.WRITE);
  assert.equal(normalizeCompanyProfileV2Mode("invalid"), COMPANY_PROFILE_V2_MODES.OFF);
  assert.deepEqual(applyCompanyProfileMode({
    originalRecord: { id: "original" },
    projectedRecord: { id: "projected" },
    mode: "invalid"
  }), { id: "original" });
});

test("company profile adapters keep off and shadow profile fields unwritten", () => {
  const original = companyRecord();
  const shadowEvents = [];
  const off = applyCompanyProfileProjection(original, { mode: "off" });
  const shadow = applyCompanyProfileProjection(original, {
    mode: "shadow",
    recordShadowDrift: (event) => shadowEvents.push(event)
  });

  assert.deepEqual(off.sections, original.sections);
  assert.deepEqual(shadow.sections, original.sections);
  assert.equal(shadowEvents.length, 1);
  assert.equal(shadowEvents[0].entryId, original.id);
  assert.equal(shadowEvents[0].projectedFields.includes("公司定位"), false);
  assert.ok(shadowEvents[0].changedSectionKeys.includes("公司定位"));
  assert.equal(off.companyProfile, undefined);
  assert.equal(shadow.companyProfile, undefined);
  assert.equal(original.companyProfile, undefined);
});

test("write mode persists shared profile for Chinese and overseas records", () => {
  const company = applyCompanyProfileProjection(companyRecord(), { mode: "write" });
  const overseas = applyUsCompanyProfileProjection({
    ...companyRecord(),
    id: "overseas_mode_1",
    type: "US公司",
    nameEn: "Mode Test"
  }, { mode: "write" });

  assert.equal(company.companyProfile.schemaVersion, 2);
  assert.equal(overseas.companyProfile.schemaVersion, 2);
  assert.equal(company.companyProfileProjection.sourceRevision, company.companyProfile.sourceRevision);
  assert.equal(overseas.companyProfileProjection.sourceRevision, overseas.companyProfile.sourceRevision);
});

test("profile mode shadow callback only runs when projected data changes", () => {
  const record = { id: "same", sections: {} };
  let calls = 0;
  const result = applyCompanyProfileMode({
    originalRecord: record,
    projectedRecord: structuredClone(record),
    mode: "shadow",
    recordShadowDrift: () => { calls += 1; }
  });
  assert.equal(result, record);
  assert.equal(calls, 0);
});
