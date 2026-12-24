function createEntryVersionRoutes(deps) {
  const {
    json,
    logApi,
    readBodyJson,
    isAdminUser,
    entryMutationAuthorization,
    entryVersionApiService,
    executeEntryCommand = null,
    executeEntryQuery = null
  } = deps;

  async function handle(req, res, url, context = {}) {
    const currentUser = context.currentUser || {};
    if (req.method === "POST" && url.pathname === "/api/entries/update") {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      const authorization = await entryMutationAuthorization.authorizeUpdate({ user: currentUser, payload });
      if (!authorization.ok) {
        await json(res, authorization, authorization.status || 403);
        return true;
      }
      const message = { ...payload, actor: authorization.actor };
      const result = executeEntryCommand
        ? await executeEntryCommand("entry.update", message)
        : await entryVersionApiService.updateEntry(message);
      await json(res, result, entryMutationStatus(result));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/entries/create") {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      const authorization = await entryMutationAuthorization.authorizeCreate({ user: currentUser, payload });
      if (!authorization.ok) {
        await json(res, authorization, authorization.status || 403);
        return true;
      }
      const message = { ...payload, actor: authorization.actor };
      const result = executeEntryCommand
        ? await executeEntryCommand("entry.create", message)
        : await entryVersionApiService.createEntry(message);
      await json(res, result, entryMutationStatus(result));
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/entries/versions") {
      logApi(req.method, url.pathname);
      const message = {
        entryId: url.searchParams.get("entryId"),
        limit: url.searchParams.get("limit"),
        offset: url.searchParams.get("offset")
      };
      await json(res, executeEntryQuery
        ? await executeEntryQuery("entry.version.list", message)
        : await entryVersionApiService.listEntryVersions(message.entryId, {
            limit: message.limit,
            offset: message.offset
          }));
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/entries/version") {
      logApi(req.method, url.pathname);
      const message = { versionId: url.searchParams.get("versionId") };
      await json(res, executeEntryQuery
        ? await executeEntryQuery("entry.version.get", message)
        : await entryVersionApiService.getEntryVersion(message.versionId));
      return true;
    }
    if (req.method === "GET" && url.pathname === "/api/entries/versions/compare") {
      logApi(req.method, url.pathname);
      const message = { versionId: url.searchParams.get("versionId") };
      await json(res, executeEntryQuery
        ? await executeEntryQuery("entry.version.compare", message)
        : await entryVersionApiService.compareEntryVersion(message.versionId));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/entries/versions/restore") {
      logApi(req.method, url.pathname);
      if (!isAdminUser(currentUser)) {
        await json(res, { ok: false, error: "需要管理员权限" }, 403);
        return true;
      }
      const message = await readBodyJson(req);
      const result = executeEntryCommand
        ? await executeEntryCommand("entry.version.restore", message)
        : await entryVersionApiService.restoreEntryVersion(message);
      await json(res, result);
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/entries/versions/restore-field") {
      logApi(req.method, url.pathname);
      if (!isAdminUser(currentUser)) {
        await json(res, { ok: false, error: "需要管理员权限" }, 403);
        return true;
      }
      const message = await readBodyJson(req);
      const result = executeEntryCommand
        ? await executeEntryCommand("entry.version.restore-field", message)
        : await entryVersionApiService.restoreEntryVersionField(message);
      await json(res, result);
      return true;
    }
    return false;
  }

  return { handle };
}

module.exports = { createEntryVersionRoutes };

function entryMutationStatus(result = {}) {
  return result?.code === "REPORT_QUALITY_REJECTED" ? 422 : 200;
}
