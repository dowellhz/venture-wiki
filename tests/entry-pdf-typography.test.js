"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { PDF_TYPOGRAPHY } = require("../report/entry-pdf-typography.js");

test("entry PDF typography keeps readable body list quote and table sizes", () => {
  assert.deepEqual(PDF_TYPOGRAPHY, {
    body: {
      fontSize: 10.8,
      lineGap: 3.8
    },
    list: {
      fontSize: 10.4,
      lineGap: 4.2
    },
    quote: {
      fontSize: 9.2,
      lineGap: 3.4
    },
    table: {
      bodyFontSize: 9.2,
      headerFontSize: 9.4,
      lineGap: 2.8
    },
    financialTable: {
      bodyFontSize: 8.2,
      headerFontSize: 8.2,
      lineGap: 2.4
    }
  });
});
