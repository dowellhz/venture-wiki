"use strict";
const { JSDOM } = require("jsdom");
const assert = require("node:assert/strict");
const test = require("node:test");
const { createUsCompanyPipelineDraftViewService } = require("../us-company/pipeline-draft-view-service.js");
const { US_COMPANY_CORE_DETAIL_SECTIONS } = require("../us-company/profile-builder.js");

test("retained draft view shows partial content, all core columns and the failure without rendering injected HTML", async () => {
  const service = createUsCompanyPipelineDraftViewService({ store: {
    readLatestPipelineCheckpoint: async (identity) => {
      assert.deepEqual(identity, { namespace: "usCompanyPublish", ownerId: "c1" });
      return { status: "failed", data: { nextStep: "profile", failureReason: "model timeout",
        partialByStage: { profile: { title: "Acme", sections: { 公司简介: '<script>alert(1)</script>source-backed draft' } } } } };
    }
  } });
  const result = await service.readDraft({ ownerId: "c1" });
  const html = service.renderDraft(result);
  assert.equal(result.partial, true);
  assert.match(html, /model timeout/);
  assert.match(html, /source-backed draft/);
  assert.equal(JSDOM.fragment(html).querySelector("script"), null);
  for (const title of US_COMPANY_CORE_DETAIL_SECTIONS) assert.ok(html.includes(`<h2>${title}</h2>`));
});

test("draft view distinguishes missing content from unavailable storage", async () => {
  assert.equal((await createUsCompanyPipelineDraftViewService({}).readDraft({ ownerId: "c" })).status, 503);
  const service = createUsCompanyPipelineDraftViewService({ store: { readLatestPipelineCheckpoint: async () => null } });
  assert.equal((await service.readDraft({ ownerId: "c" })).status, 404);
  assert.equal((await service.readDraft({})).status, 400);
});
