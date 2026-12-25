"use strict";

const DECEMBER_2026 = Object.freeze([
  Object.freeze({
    id: "202612240001_radar_draft_budget_lookup",
    description: "Index radar draft bindings for material vector budget ownership",
    relativePath: "sql/migrations/202612240001_radar_draft_budget_lookup.sql",
    checksum: "220e79b2260455df4c7dee76ffeefca5d5ff009ff6cde7471febd3ffda2d3095"
  }),
  Object.freeze({
    id: "202612240002_us_radar_activity",
    description: "Index active overseas company ingest jobs for directory polling",
    relativePath: "sql/migrations/202612240002_us_radar_activity.sql",
    checksum: "f7d5774a5faf059b83f8edb8e9cdf5e73c5a6312f6b35e3e9e644672e5a56ac8"
  }),
  Object.freeze({
    id: "202612250002_reader_lookup",
    description: "Index exact search titles and non-archived workspace drafts",
    relativePath: "sql/migrations/202612250002_reader_lookup.sql",
    checksum: "24c77aace1b072e7bb2f10155a3102ed46481d2e1e69ccf2c334c2e3cb1f83ba"
  })
]);

module.exports = { DECEMBER_2026 };
