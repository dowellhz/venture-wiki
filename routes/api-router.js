const { createApiRouteRegistry } = require("./api-route-registry.js");
const { createDefaultApiRouteContributions } = require("./api-route-contributions.js");
const {
  createApiRouteContributionRegistry
} = require("./api-route-contribution-registry.js");
const { buildCoreClientStateViewModel } = require("../entry/client-state-view-model-service.js");
const { createPermissionService, PERMISSIONS } = require("../auth/permission-service.js");
const { createSmokeApiAccessPolicy } = require("../auth/smoke-api-access-policy.js");

function createApiRouter(deps) {
  const {
    json,
    readClientState,
    readClientStateCore,
    authService,
    internalApiToken = "",
    mcpMemoryRuntime = null
  } = deps;
  const permissionService = deps.permissionService || createPermissionService();
  const smokeApiAccessPolicy = deps.smokeApiAccessPolicy || createSmokeApiAccessPolicy();
  const isAdminUser = (user = {}) => permissionService.hasPermission(user, PERMISSIONS.USER_MANAGE);

  let personDuplicateReviewStateService = { attachReviewState: (state) => state };
  const moduleRouteContributions = resolveModuleRouteContributions(deps);
  const replacedRouteIds = moduleRouteContributions
    .map((contribution) => String(contribution.replaces || "").trim())
    .filter(Boolean);
  const registry = createApiRouteRegistry({
    ...deps,
    permissionService,
    disabledApiRouteIds: replacedRouteIds
  }, {
    isAdminUser,
    readClientStateForResponse,
    readWikiDirectoryState,
    hydratePersonJobStatusNames,
    buildCoreClientStateViewModel
  });
  personDuplicateReviewStateService = registry.personDuplicateReviewStateService;
  const { mcpRoutes } = registry.routes;
  const routeDispatcher = createApiRouteContributionRegistry();
  routeDispatcher.registerAll(
    createDefaultApiRouteContributions(registry.routes)
      .filter((contribution) => !replacedRouteIds.includes(contribution.id))
  );
  routeDispatcher.registerAll(moduleRouteContributions);

  async function handle(req, res, url) {
    if (mcpMemoryRuntime?.oauthRoutes.matches(url)) return mcpMemoryRuntime.oauthRoutes.handle(req, res, url);
    const isMcpRequest = mcpRoutes.matches(url);
    if (!url.pathname.startsWith("/api/") && !isMcpRequest) return false;

    if (isMcpRequest && mcpMemoryRuntime && !isMcpTokenRequest(req, internalApiToken)) {
      const token = /^Bearer ([^\s]+)$/i.exec(String(req.headers?.authorization || ""))?.[1];
      if (token) {
        try {
          const auth = await mcpMemoryRuntime.provider.verifyAccessToken(token);
          return mcpMemoryRuntime.routes.handle(req, res, url, { currentUser: auth.extra.user });
        } catch (error) {
          if (error?.errorCode !== "invalid_token") throw error;
        }
      }
      return json(res, { error: "unauthorized" }, 401, { "WWW-Authenticate": mcpMemoryRuntime.challenge });
    }
    if (isMcpRequest) {
      let currentUser = null;
      if (isMcpTokenRequest(req, internalApiToken)) {
        currentUser = { username: "system-mcp", role: "system" };
      } else if (authService?.requireAuth) {
        currentUser = await authService.requireAuth(req, res, json);
      } else {
        json(res, { ok: false, error: "Unauthorized" }, 401);
      }
      if (!currentUser) return true;
      return mcpRoutes.handle(req, res, url, { currentUser });
    }

    if (await routeDispatcher.dispatch("public", req, res, url)) return true;
    if (await routeDispatcher.dispatch("pre-auth", req, res, url)) return true;
    const internalWorker = isInternalWorkerRequest(req, internalApiToken);
    const currentUser = internalWorker
      ? { username: "system-worker", role: "system" }
      : await authService?.requireAuth(req, res, json);
    if (!currentUser) {
      if (!authService?.requireAuth) json(res, { ok: false, error: "Unauthorized" }, 401);
      return true;
    }

    const smokeAccess = smokeApiAccessPolicy.authorize({
      user: currentUser,
      method: req.method,
      pathname: url.pathname
    });
    if (!smokeAccess.ok) {
      await json(res, smokeAccess, smokeAccess.status || 403);
      return true;
    }

    if (internalWorker
      && await routeDispatcher.dispatch("internal", req, res, url, { currentUser })) return true;
    return routeDispatcher.dispatch("protected", req, res, url, { currentUser });
  }

  async function readClientStateForResponse() {
    const readCompactState = readClientStateCore || readClientState;
    if (typeof readCompactState !== "function") {
      throw new Error("compact client state reader is unavailable");
    }
    const clientState = buildCoreClientStateViewModel(await readCompactState());
    return personDuplicateReviewStateService.attachReviewState(clientState);
  }

  async function readWikiDirectoryState() {
    const readCompactState = readClientStateCore || readClientState;
    if (typeof readCompactState !== "function") {
      throw new Error("compact wiki directory state reader is unavailable");
    }
    const state = await readCompactState();
    return buildCoreClientStateViewModel(state);
  }

  return { handle };
}

function resolveModuleRouteContributions(deps = {}) {
  const explicit = Array.isArray(deps.apiRouteContributions) ? deps.apiRouteContributions : [];
  const catalog = deps.applicationModuleCatalog;
  const fromCatalog = typeof catalog?.listContributions === "function"
    ? catalog.listContributions("api-routes").map((item) => item.value)
    : [];
  const factories = typeof catalog?.listContributions === "function"
    ? catalog.listContributions("api-route-factories").map((item) => item.value)
    : [];
  const created = factories.map((factory) => {
    if (typeof factory?.create !== "function") {
      throw new Error(`API route factory "${factory?.id || "unknown"}" requires create`);
    }
    return factory.create(deps);
  });
  return [...explicit, ...fromCatalog, ...created];
}

function isInternalWorkerRequest(req, internalApiToken) {
  const expected = String(internalApiToken || "").trim();
  if (!expected) return false;
  const actual = String(req?.headers?.["x-internal-worker-token"] || "").trim();
  return actual && actual === expected;
}

function isMcpTokenRequest(req, internalApiToken) {
  const expected = String(internalApiToken || "").trim();
  if (!expected) return false;
  const workerToken = String(req?.headers?.["x-internal-worker-token"] || "").trim();
  const authorization = String(req?.headers?.authorization || "").trim();
  const bearerToken = authorization.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || "";
  return workerToken === expected || bearerToken === expected;
}

async function hydratePersonJobStatusNames(status = {}, readPersonStatusEntries = async () => []) {
  const needsHydration = [
    ...(Array.isArray(status.activeJobs) ? status.activeJobs : []),
    ...(Array.isArray(status.completedJobs) ? status.completedJobs : []),
    status.jobId ? status : null
  ].filter((job) => job && isPersonEnrichmentStatusJob(job) && !String(job.payload?.personName || job.result?.personName || "").trim());
  if (!needsHydration.length) return status;
  let entries = [];
  try {
    const lookup = buildPersonStatusLookup(needsHydration);
    if (lookup.personIds.length) {
      entries = await readPersonStatusEntries({ ...lookup, companyNames: [] });
      if (!Array.isArray(entries)) entries = [];
    }
    const found = new Set(entries.filter(entry => entry?.type === "人物" && entry.title).map(entry => entry.id));
    const unresolved = needsHydration.filter(job => !found.has(statusPersonId(job)));
    const fallback = buildPersonStatusLookup(unresolved);
    if (fallback.companyNames.length) {
      const related = await readPersonStatusEntries({ ...fallback, personIds: [], limit: lookup.limit });
      if (Array.isArray(related)) entries = entries.concat(related);
    }
  } catch {
    if (!entries?.length) return status;
  }
  if (!entries.length) return status;
  const hydrate = (job) => hydratePersonJobRecord(job, entries);
  return {
    ...status,
    activeJobs: Array.isArray(status.activeJobs) ? status.activeJobs.map(hydrate) : status.activeJobs,
    completedJobs: Array.isArray(status.completedJobs) ? status.completedJobs.map(hydrate) : status.completedJobs,
    ...(status.jobId ? hydrate(status) : {})
  };
}

function buildPersonStatusLookup(jobs = []) {
  const personIds = [];
  const companyNames = [];
  for (const job of jobs) {
    const payload = job?.payload || {};
    const result = job?.result || {};
    const progress = job?.progress || job?.lastProgress || {};
    personIds.push(payload.personId, result.personId, progress.personId);
    companyNames.push(payload.companyName, result.companyName, progress.companyName);
  }
  return {
    personIds: Array.from(new Set(personIds.map((value) => String(value || "").trim()).filter(Boolean))),
    companyNames: Array.from(new Set(companyNames.map((value) => String(value || "").trim()).filter(Boolean))),
    limit: Math.min(100, Math.max(10, jobs.length * 4))
  };
}

function hydratePersonJobRecord(job = {}, entries = []) {
  if (!isPersonEnrichmentStatusJob(job)) return job;
  const payload = job.payload || {};
  if (String(payload.personName || "").trim()) return job;
  const person = findPersonForStatusJob(job, entries);
  if (!person?.title) return job;
  return {
    ...job,
    payload: {
      ...payload,
      personName: person.title
    }
  };
}

function statusPersonId(job) {
  const progress = job.progress || job.lastProgress;
  return String(job.payload?.personId || job.result?.personId || progress?.personId || "").trim();
}

function findPersonForStatusJob(job = {}, entries = []) {
  const payload = job.payload || {};
  const result = job.result || {};
  const progress = job.progress || job.lastProgress || {};
  const personId = statusPersonId(job);
  if (personId) {
    const byId = entries.find((entry) => entry?.type === "人物" && entry.id === personId);
    if (byId) return byId;
  }
  const companyName = String(payload.companyName || result.companyName || progress.companyName || "").trim();
  if (!companyName) return null;
  const matches = entries
    .filter((entry) => entry?.type === "人物")
    .filter((entry) => personMatchesCompany(entry, companyName));
  return matches.find((entry) => personHasCeoRoleForCompany(entry, companyName)) || (matches.length === 1 ? matches[0] : null);
}

function personMatchesCompany(person = {}, companyName = "") {
  const target = normalizeStatusName(companyName);
  if (!target) return false;
  const profile = person.personProfile || {};
  const companies = [
    ...(Array.isArray(profile.currentCompanies) ? profile.currentCompanies : []),
    ...(Array.isArray(profile.companyRelations) ? profile.companyRelations.flatMap((relation) => [
      relation.companyName,
      ...(Array.isArray(relation.companyNames) ? relation.companyNames : [])
    ]) : [])
  ];
  return companies.some((name) => normalizeStatusName(name) === target);
}

function personHasCeoRoleForCompany(person = {}, companyName = "") {
  const target = normalizeStatusName(companyName);
  const relations = Array.isArray(person.personProfile?.companyRelations) ? person.personProfile.companyRelations : [];
  return relations.some((relation) => {
    const names = [relation.companyName, ...(Array.isArray(relation.companyNames) ? relation.companyNames : [])];
    return names.some((name) => normalizeStatusName(name) === target) && /CEO|首席执行官|chief executive|founder\s*&\s*ceo|创始人兼\s*CEO/i.test(String(relation.role || ""));
  });
}

function isPersonEnrichmentStatusJob(job = {}) {
  const value = String(job.type || job.jobId || job.id || "");
  return /person[_-]?enrichment/i.test(value) || /person[_-]?ceo[_-]?enrichment/i.test(value);
}

function normalizeStatusName(value = "") {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, "");
}

module.exports = {
  buildPersonStatusLookup,
  createApiRouter,
  hydratePersonJobRecord,
  hydratePersonJobStatusNames,
  _test: { isMcpTokenRequest, resolveModuleRouteContributions }
};
