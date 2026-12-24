"use strict";
const assert = require("node:assert/strict");

// These checks are about rendered text, including punctuation, not link trust.
function assertTextFragment(text, fragment, expected = true) {
  assert.equal(typeof text, "string");
  assert.equal(text.includes(fragment), expected, `Expected text ${expected ? "to contain" : "to omit"} ${JSON.stringify(fragment)}`);
}

module.exports = { assertTextFragment };
