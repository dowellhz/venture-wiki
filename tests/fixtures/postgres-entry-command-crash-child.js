"use strict";

const { createPostgresWikiStore } = require("../../storage/postgres/postgres-wiki-store.js");

async function main() {
  const databaseUrl = String(process.env.POSTGRES_COMMAND_CHILD_DATABASE_URL || "");
  const entry = JSON.parse(String(process.env.POSTGRES_COMMAND_CHILD_ENTRY || "{}"));
  if (!databaseUrl || !entry.id) throw new Error("Entry command crash child requires database and entry");
  const store = createPostgresWikiStore({
    databaseUrl,
    role: "entry-command-crash-child",
    entryStoragePreparer: async (value) => ({ entry: value, industryReport: null }),
    investmentFieldTaxonomy: []
  });
  process.send?.({ type: "started" });
  const result = await store.commitVersionedEntryMutation({
    entry,
    actor: "integration-test-child",
    reason: "process crash rollback",
    source: "entry-command-crash-child",
    changedFields: ["summary"]
  });
  process.send?.({ type: "completed", result });
  await store.close();
}

main().then(
  () => process.exit(0),
  (error) => {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exit(1);
  }
);
