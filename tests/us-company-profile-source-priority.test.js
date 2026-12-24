const assert = require("node:assert/strict");
const test = require("node:test");

const { sourceTypePriority } = require("../us-company/profile-source-priority.js");

test("US profile source priority orders every known source type", () => {
  assert.deepEqual([
    "funding_news",
    "external_article",
    "accelerator_profile",
    "press_release",
    "product_page",
    "company_blog",
    "unknown",
    "official_site",
    "manual"
  ].map(sourceTypePriority), [10, 15, 20, 35, 45, 50, 60, 70, 90]);
  assert.equal(sourceTypePriority(null), 60);
});
