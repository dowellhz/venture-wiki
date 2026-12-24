#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stdin } from "node:process";
import authModule from "../auth/auth-service.js";
import authStateModule from "../auth/auth-state-access.js";
import postgres from "../storage/data-access/postgres-runtime-data-access.js";
import cliOutput from "../shared/cli-output.js";
import results from "../shared/result.js";
import runtime from "../shared/runtime-config.js";
import serverPaths from "../server/server-paths.js";

const { Result, resultToError } = results;
const { writeJson, writeStderr } = cliOutput;

export async function initializeAdmin({ store, password }) {
  if (!password || !password.trim()) throw new Error("Admin password is required");
  await store.ensureSchema();
  const access = authStateModule.createAuthStateAccess({
    isPostgresStorageEnabled: () => true,
    postgresWikiStore: store
  });
  const auth = authModule.createAuthService({
    // Every compare-and-swap retry must check the *new* snapshot before writing.
    mutateAuthState: mutate => access.mutateAuthState(state => {
      if (state.users.length || state.authSessions.length) {
        return Result.fail("Existing users or sessions. Refusing to initialize admin.", {
          code: "auth_already_initialized"
        });
      }
      return mutate(state);
    }),
    appendAuditEvent: async () => {}
  });
  const created = await auth.createUser({ username: "admin", password }, "initial-admin");
  if (!created.ok) throw resultToError(created);
  return Result.ok({ username: "admin" });
}

export async function readPassword(input) {
  if (input.isTTY) throw new Error("Pipe one password via stdin. See README.md for a hidden prompt.");
  input.setEncoding("utf8");
  let value = "";
  for await (const chunk of input) {
    value += chunk;
    if (value.length > 4096) throw new Error("Admin password input too long");
  }
  value = value.replace(/\r?\n$/, "");
  if (/[\r\n]/.test(value)) throw new Error("Expected exactly one password");
  return value;
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  await runtime.loadEnvFile(serverPaths.createServerPaths(root).envFile);
  const databaseUrl = runtime.getRuntimeEnvValue("DATABASE_URL");
  if (!databaseUrl) throw new Error("DATABASE_URL is not configured");
  const password = await readPassword(stdin);
  const store = postgres.createPostgresBootstrapDataAccess({ databaseUrl });
  try {
    writeJson(await initializeAdmin({ store, password }));
  } finally {
    await store.close();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    writeStderr(error.message);
    process.exitCode = 1;
  });
}
