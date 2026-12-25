"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/us-company/company-detail-state.js");

test("a newer local edit invalidates a recent overseas page, even when the company id is an alias", () => {
  const live = { id: "entry", companyId: "c1", updatedAt: "v1" };
  const state = create({
    getState: () => ({ usCompanyEntries: [live] }),
    getRenderState: () => state.snapshot(),
    companyDetailKey: id => id,
    resources: { begin() {}, resolve() {}, get: () => ({ requestId: "r" }) }
  });
  const actions = state.actions;
  actions.beginCompanyDetail("c1");
  actions.applyCompanyDetail({ company: { id: "c1" }, entry: { id: "entry", updatedAt: "v1" } });
  assert.equal(actions.clearCompanyDetail().selectedCompanyId, "");
  assert.equal(actions.beginCompanyDetail("c1").selectedCompanyLoading, false);
  live.updatedAt = "v2";
  assert.equal(actions.beginCompanyDetail("c1").selectedCompanyLoading, true);
});
