const assert = require("node:assert/strict");
const test = require("node:test");
const { create } = require("../frontend/admin-render-controller.js");

test("admin render controller defers while config input is focused", () => {
  const input = { tagName: "INPUT" };
  global.document = { activeElement: input };
  const controller = create({
    $: (selector) => selector === "#modelConfig" ? { contains: (node) => node === input } : null,
    getCurrentView: () => "admin",
    adminViewModel: { isConfigDraftActive: () => false }
  });

  assert.equal(controller.shouldDeferAdminConfigRender(), true);
  assert.equal(controller.shouldPreserveRuntimeConfigDraft(), true);
});

test("admin render controller flushes deferred user management render after blur", () => {
  global.document = { activeElement: null };
  let rendered = false;
  const controller = create({
    $: (selector) => selector === "#userManagementConfig" ? { contains: () => false } : null,
    getCurrentView: () => "user",
    adminViewModel: { getDeferredUserManagementRender: () => true },
    renderAdmin: () => { rendered = true; },
    schedule: (callback) => callback()
  });

  controller.flushDeferredUserManagementRender();

  assert.equal(rendered, true);
});
