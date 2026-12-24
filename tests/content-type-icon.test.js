"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { renderContentTypeIcon } = require("../frontend/content-type-icon.js");

test("content type icon maps entities to compact accessible glyphs", () => {
  assert.match(renderContentTypeIcon("company"), /related-content-icon-company/);
  assert.match(renderContentTypeIcon("person"), /related-content-icon-person/);
  assert.match(renderContentTypeIcon("paper"), /related-content-icon-document/);
  assert.match(renderContentTypeIcon("technology"), /related-content-icon-category/);
  assert.match(renderContentTypeIcon(""), /aria-hidden="true"/);
});
