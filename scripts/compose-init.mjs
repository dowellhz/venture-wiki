import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cli from "../shared/cli-output.js";
import runtime from "../shared/runtime-config.js";
import postgres from "../storage/data-access/postgres-runtime-data-access.js";
import { initializeAdmin } from "./init-admin.mjs";

// Save before writing the account so a restart can finish the same initialization.
export async function initializeCompose({ store, loadOrCreatePassword, initialize = initializeAdmin }) {
  const state = await store.readAuthState();
  if (state?.users?.length || state?.authSessions?.length) return;
  await initialize({ store, password: await loadOrCreatePassword() });
}

async function main() {
  const databaseUrl = runtime.getRuntimeEnvValue("DATABASE_URL");
  const directory = runtime.getRuntimeEnvValue("WIKI_BOOTSTRAP_DIR");
  if (!directory || !databaseUrl) throw new Error("Missing Compose configuration");
  const file = path.join(directory, "initial-admin-password");
  const store = postgres.createPostgresBootstrapDataAccess({ databaseUrl });
  try {
    await initializeCompose({ store, loadOrCreatePassword: async () => {
      try {
        await writeFile(file, randomBytes(32).toString("base64url") + "\n", { flag: "wx", mode: 0o600, flush: true });
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
      const value = (await readFile(file, "utf8")).trim();
      if (!/^[A-Za-z0-9_-]{43}$/.test(value)) throw new Error("Invalid initial password file");
      return value;
    } });
  } finally {
    await store.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => {
    cli.writeStderr("Compose initialization failed. Check database readiness and the private data volume.");
    process.exitCode = 1;
  });
}
