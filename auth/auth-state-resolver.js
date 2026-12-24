function resolveAuthStateWithFallback(primary = {}, fallback = {}) {
  const primaryUsers = normalizeArray(primary.users);
  const fallbackUsers = normalizeArray(fallback.users);
  const useFallbackUsers = primaryUsers.length === 0 && fallbackUsers.length > 0;
  return {
    users: useFallbackUsers ? fallbackUsers : primaryUsers,
    authSessions: useFallbackUsers
      ? normalizeArray(fallback.authSessions)
      : normalizeArray(primary.authSessions),
    revision: Math.max(0, Number(primary.revision) || 0)
  };
}

function normalizeArray(value) {
  return Array.isArray(value) ? value : [];
}

module.exports = {
  resolveAuthStateWithFallback
};
