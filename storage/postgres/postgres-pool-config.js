const { getRuntimeEnvValue } = require("../../shared/runtime-config.js");
function readPositiveIntEnv(name, fallback) {
  const value = Number(getRuntimeEnvValue(name));
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function readNonNegativeIntEnv(name, fallback) {
  const value = Number(getRuntimeEnvValue(name));
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

function buildPostgresPoolOptions({
  connectionString,
  maxEnv = "POSTGRES_POOL_MAX",
  defaultMax = 4,
  idleTimeoutEnv = "POSTGRES_POOL_IDLE_TIMEOUT_MS",
  defaultIdleTimeoutMs = 30000,
  connectionTimeoutEnv = "POSTGRES_POOL_CONNECTION_TIMEOUT_MS",
  defaultConnectionTimeoutMs = 5000
} = {}) {
  return {
    connectionString,
    max: readPositiveIntEnv(maxEnv, readPositiveIntEnv("POSTGRES_POOL_MAX", defaultMax)),
    idleTimeoutMillis: readPositiveIntEnv(idleTimeoutEnv, readPositiveIntEnv("POSTGRES_POOL_IDLE_TIMEOUT_MS", defaultIdleTimeoutMs)),
    connectionTimeoutMillis: readNonNegativeIntEnv(
      connectionTimeoutEnv,
      readNonNegativeIntEnv("POSTGRES_POOL_CONNECTION_TIMEOUT_MS", defaultConnectionTimeoutMs)
    )
  };
}

module.exports = {
  buildPostgresPoolOptions
};
