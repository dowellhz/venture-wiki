function createAuthRoutes(deps) {
  const {
    authService,
    json,
    logApi,
    readBodyJson,
    isAdminUser,
    readBootstrapState = async () => null,
    readInitialBootstrapState = null,
    getBootstrapServerInfo = () => null
  } = deps;

  async function handlePublic(req, res, url) {
    if (url.pathname === "/api/auth/bootstrap" && req.method === "GET") {
      logApi(req.method, url.pathname);
      const user = await authService?.currentUser(req);
      if (!user) {
        await json(res, { ok: true, authenticated: false, user: null });
        return true;
      }
      const scope = url.searchParams.get("scope");
      const readBootstrap = ["initial", "directory", "reader"].includes(scope) && typeof readInitialBootstrapState === "function"
        ? () => readInitialBootstrapState({ scope })
        : readBootstrapState;
      const [state, serverInfo] = await Promise.all([
        readBootstrap(),
        Promise.resolve(getBootstrapServerInfo())
      ]);
      await json(res, { ok: true, authenticated: true, user, state, serverInfo });
      return true;
    }
    if (url.pathname === "/api/auth/me" && req.method === "GET") {
      logApi(req.method, url.pathname);
      const user = await authService?.currentUser(req);
      await json(res, { ok: true, authenticated: Boolean(user), user });
      return true;
    }
    if (url.pathname === "/api/auth/login" && req.method === "POST") {
      logApi(req.method, url.pathname);
      const result = await authService.login({ ...(await readBodyJson(req)), req });
      if (!result.ok) await json(res, result, 401);
      else await json(res, { ok: true, user: result.user }, 200, { "Set-Cookie": result.cookie });
      return true;
    }
    if (url.pathname === "/api/auth/logout" && req.method === "POST") {
      logApi(req.method, url.pathname);
      const result = await authService.logout(req);
      await json(res, { ok: true }, 200, { "Set-Cookie": result.cookie });
      return true;
    }
    return false;
  }

  async function handleProtected(req, res, url, context = {}) {
    const currentUser = context.currentUser || {};
    if (req.method === "GET" && url.pathname === "/api/auth/users") {
      logApi(req.method, url.pathname);
      if (!isAdminUser(currentUser)) await json(res, { ok: false, error: "需要管理员权限" }, 403);
      else await json(res, { ok: true, users: await authService.listUsers() });
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/auth/users") {
      logApi(req.method, url.pathname);
      if (!isAdminUser(currentUser)) await json(res, { ok: false, error: "需要管理员权限" }, 403);
      else await json(res, await authService.createUser(await readBodyJson(req), currentUser.username));
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/auth/users/password") {
      logApi(req.method, url.pathname);
      const payload = await readBodyJson(req);
      const requestedUsername = String(payload.username || "").trim().toLowerCase();
      const currentUsername = String(currentUser.username || "").trim().toLowerCase();
      if (!isAdminUser(currentUser) && requestedUsername !== currentUsername) {
        await json(res, { ok: false, error: "只能修改自己的密码" }, 403);
      } else {
        await json(res, await authService.updatePassword(payload, currentUser.username));
      }
      return true;
    }
    if (req.method === "POST" && url.pathname === "/api/auth/users/delete") {
      logApi(req.method, url.pathname);
      if (!isAdminUser(currentUser)) await json(res, { ok: false, error: "需要管理员权限" }, 403);
      else await json(res, await authService.deleteUser(await readBodyJson(req), currentUser.username));
      return true;
    }
    return false;
  }

  return { handlePublic, handleProtected };
}

module.exports = { createAuthRoutes };
