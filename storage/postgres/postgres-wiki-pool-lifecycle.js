const { createPostgresPoolObservability } = require("./postgres-pool-observability.js");
const { getRuntimeEnvValue } = require("../../shared/runtime-config.js");
const { Result } = require("../../shared/result.js");
const { createLogger } = require("../../shared/logger.js");
const { buildPostgresPoolOptions } = require("./postgres-pool-config.js");
const {
  createPostgresSchemaReadinessService
} = require("./migrations/postgres-schema-readiness-service.js");

const poolLogger = createLogger({ name: "postgres-wiki-pool" });

function createPostgresWikiPoolLifecycle({
  databaseUrl = "",
  logger = poolLogger,
  role = "wiki",
  observability = createPostgresPoolObservability({ role }),
  createPool = null,
  createSchemaReadiness = createPostgresSchemaReadinessService
} = {}) {
  let poolPromise = null;
  let poolDatabaseUrl = "";
  let initialized = false;
  let readinessPromise = null;

  async function getPool() {
    const currentDatabaseUrl = databaseUrl || getRuntimeEnvValue("DATABASE_URL") || "";
    if (!currentDatabaseUrl) return null;
    if (poolPromise && poolDatabaseUrl !== currentDatabaseUrl) {
      const oldPool = await poolPromise;
      await oldPool?.end?.().catch(() => {});
      poolPromise = null;
      initialized = false;
      readinessPromise = null;
    }
    if (!poolPromise) {
      poolDatabaseUrl = currentDatabaseUrl;
      poolPromise = Promise.resolve().then(() => {
        const options = buildPostgresPoolOptions({
          connectionString: currentDatabaseUrl,
          maxEnv: "POSTGRES_WIKI_POOL_MAX",
          defaultMax: 4
        });
        if (createPool) return attachPostgresPoolErrorHandler(createPool(options), { logger });
        let pg;
        try {
          pg = require("pg");
        } catch {
          return null;
        }
        const pool = new pg.Pool(options);
        attachPostgresPoolErrorHandler(pool, { logger });
        return pool;
      });
    }
    return poolPromise;
  }

  async function ensureSchema() {
    const pool = await getPool();
    if (!pool || initialized) return Boolean(pool);
    if (!readinessPromise) {
      const checkedPool = pool;
      const pending = Promise.resolve().then(async () => {
        const readiness = await createSchemaReadiness({ query: pool.query.bind(pool) }).check();
        if (!readiness.ok) {
          const migrationHint = readiness.missing?.length || readiness.mismatched?.length
            ? '. Run "npm run postgres:migrate:apply" before starting the service.' : "";
          throw new Error(`${readiness.error}${migrationHint}`);
        }
        if (await poolPromise === checkedPool) initialized = true;
        return true;
      });
      readinessPromise = pending;
    }
    const pending = readinessPromise;
    try { return await pending; }
    finally { if (readinessPromise === pending) readinessPromise = null; }
  }

  async function checkReadiness() {
    const pool = await getPool();
    if (!pool) {
      return Result.ok({
        mode: "local",
        databaseConfigured: false
      });
    }
    const readiness = await createPostgresSchemaReadinessService({
      query: pool.query.bind(pool)
    }).check();
    if (!readiness.ok) {
      return Result.fail(readiness.error, {
        mode: "postgres",
        databaseConfigured: true,
        schema: readiness
      });
    }
    return Result.ok({
      mode: "postgres",
      databaseConfigured: true,
      schema: readiness
    });
  }

  async function query(sql, params = []) {
    const pool = await getPool();
    if (!pool) return null;
    await ensureSchema();
    const client = await observability.connect(pool);
    try { return await observability.query(client, sql, params); } finally { client.release(); }
  }

  async function withClient(callback) {
    const pool = await getPool();
    if (!pool) return null;
    await ensureSchema();
    const client = await observability.connect(pool);
    try {
      return await callback(observability.instrumentClient(client));
    } finally {
      client.release();
    }
  }

  async function close() {
    const pool = poolPromise ? await poolPromise : null;
    poolPromise = null;
    poolDatabaseUrl = "";
    initialized = false;
    readinessPromise = null;
    await pool?.end?.();
  }

  return {
    getPool,
    ensureSchema,
    checkReadiness,
    readPoolMetrics: async () => observability.snapshot(await getPool()),
    query,
    withClient,
    close,
    isEnabled: () => Boolean(databaseUrl || getRuntimeEnvValue("DATABASE_URL") || "")
  };
}

function attachPostgresPoolErrorHandler(pool, { logger = poolLogger } = {}) {
  if (typeof pool?.on !== "function") return pool;
  pool.on("error", (error) => {
    logger.error("idle client error", {
      code: String(error?.code || ""),
      severity: String(error?.severity || ""),
      message: String(error?.message || error || "unknown postgres pool error")
    });
  });
  return pool;
}

module.exports = { attachPostgresPoolErrorHandler, createPostgresWikiPoolLifecycle };
