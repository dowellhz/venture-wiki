#!/usr/bin/env node

import cliOutput from "../shared/cli-output.js";
import transientEntryPolicy from "../shared/transient-entry-policy.js";
import {
  readSmokeOptions,
  withAuthenticatedApi
} from "./smoke-playwright-harness.mjs";
import {
  cleanupSmokeEntry,
  readRegisteredSmokeFixtureIds
} from "./smoke-fixture-lifecycle.mjs";

const { writeJson, writeStderr } = cliOutput;
const { isSmokeFixtureEntry } = transientEntryPolicy;

export async function cleanupRegisteredSmokeFixtures(options = readSmokeOptions(), registryPath = process.env.WIKI_SMOKE_FIXTURE_REGISTRY) {
  const ids = await readRegisteredSmokeFixtureIds(registryPath);
  if (!ids.length) return { ok: true, discovered: 0, deleted: 0, skipped: 0 };
  return withAuthenticatedApi(options, async (client) => {
    let deleted = 0;
    let skipped = 0;
    for (const entryId of ids) {
      const response = await client.get(`/api/entries/detail?entryId=${encodeURIComponent(entryId)}&smokeCleanupCheck=${Date.now()}`);
      const payload = await response.json();
      if (payload.ok === false && !payload.entry) {
        skipped += 1;
        continue;
      }
      if (!isSmokeFixtureEntry(payload.entry)) {
        throw new Error(`refusing to delete entry without exact smoke identity: ${entryId}`);
      }
      await cleanupSmokeEntry(client, entryId);
      deleted += 1;
    }
    return { ok: true, discovered: ids.length, deleted, skipped };
  });
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  cleanupRegisteredSmokeFixtures()
    .then((result) => writeJson(result))
    .catch((error) => {
      writeStderr(error?.stack || error?.message || String(error));
      process.exitCode = 1;
    });
}
