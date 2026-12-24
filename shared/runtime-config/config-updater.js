const { readEnvMap, setRuntimeEnvValue, writeEnvMap } = require("./env-store.js");
const { normalizeRuntimeConfigUpdates } = require("./config-update-normalizers.js");

async function updateRuntimeEnvConfig(envFile, payload = {}) {
  const updates = normalizeRuntimeConfigUpdates(payload);
  const current = await readEnvMap(envFile);
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) continue;
    current.set(key, value);
    setRuntimeEnvValue(key, value);
  }
  await writeEnvMap(envFile, current);
  return { updatedKeys: Object.keys(updates) };
}

module.exports = {
  updateRuntimeEnvConfig
};
